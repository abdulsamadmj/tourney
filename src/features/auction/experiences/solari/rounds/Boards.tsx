import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '../../../rounds/contract';
import { currentTurnTeam } from '../../../rounds/contract';
import { pickKey } from '../../../rounds/picks';
import { lineOf } from '../../../rounds/formation';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, useViewport } from '../../../rounds/shared';
import { usePrefersReducedMotion } from '../../../live';
import { FlapRow, ReducedCtx, Silk, boardName } from '../Flap';
import { AMBER, Crest, fillOf, teamInk, two } from '../parts';
import { boardSurname, clockText, fitTiles, tilesW } from './util';
import { wrappedQrHeight } from '../../../wrapped/WrappedLinks';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

type Member = TeamMember & { player?: Player };
const DARK = '#0C0B09';

/** The station clock (HH:MM on flaps), ticking on the minute. */
function useClock(): string {
  const [now, setNow] = useState(() => clockText(new Date()));
  useEffect(() => {
    let id = 0;
    const arm = () => {
      const d = new Date();
      id = stageTimeout(() => {
        setNow(clockText(new Date()));
        arm();
      }, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 30);
    };
    arm();
    return () => stageClearTimeout(id);
  }, []);
  return now;
}

const Clock: React.FC<{ size: number }> = ({ size }) => {
  const t = useClock();
  return (
    <span style={{ fontSize: size }}>
      <FlapRow text={t} length={5} kind="digits" stagger={30} weight={7} label={`Time ${t}`} />
    </span>
  );
};

/* ================================================================== randomiser board */

/**
 * Between packs: the full departures board. NOW BOARDING: the team to open a pack (its name on
 * team-colour tiles), the turn order as departures (seats open, BOARDING / NEXT / FULL), and the
 * arrivals: every pick so far, newest first. Rows change by flipping, never by sliding.
 */
export const SolariRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const { w: vw, h: vh } = useViewport();
  const reduced = usePrefersReducedMotion();
  const u = vh / 100;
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
  const pot = live.unsold.length + hidden.length;
  const pad = Math.round(vw * 0.022);
  const narrow = vw < 900;

  const heroW = narrow ? vw - pad * 2 : vw * 0.52;
  const heroWord = turnTeam ? boardName(turnTeam.name).slice(0, 16) : 'COMPLETE';
  const heroF = fitTiles(heroW, heroWord.length, (narrow ? 7 : 12) * u, turnTeam ? 1.3 : 0);
  const rowF = Math.max(14, Math.min(3.2 * u, ((narrow ? vh * 0.36 : vh * 0.46) / Math.max(4, state.order.length)) * 0.5));
  const nameLen = 14;
  const statusLen = 8;

  const statusOf = (id: string) => (id === turnId ? 'BOARDING' : id === nextId ? 'NEXT' : openOf(id) === 0 ? 'FULL' : 'WAITING');
  const arrivals = shown.slice(0, narrow ? 4 : 6);
  const arrF = Math.max(14, Math.min(3 * u, rowF));

  return (
    <ReducedCtx.Provider value={reduced}>
      <motion.div className="sfr-board sf-root" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }} data-randomiser-board="">
        <header className="sfr-head" style={{ padding: `0 ${pad}px` }}>
          <span className="flex items-center" style={{ gap: '1.2vw' }}>
            <span style={{ fontSize: Math.min(4.6 * u, 52) }}>
              <FlapRow text="RANDOMISER" length={10} stagger={35} weight={7} ink={AMBER} label="Randomiser round" />
            </span>
            {!narrow && <Silk style={{ fontSize: Math.max(14, 2.2 * u) }}>Round</Silk>}
          </span>
          <span className="sfr-head-right">
            <span className="flex items-baseline" style={{ gap: '0.5em' }}>
              <Silk style={{ fontSize: Math.max(13, 2 * u) }}>Lap</Silk>
              <span className="sf-plain" style={{ fontSize: 3.4 * u }}>{state.round}</span>
            </span>
            <span className="flex items-baseline" style={{ gap: '0.5em' }}>
              <Silk style={{ fontSize: Math.max(13, 2 * u) }}>Packs</Silk>
              <span className="sf-plain" style={{ fontSize: 3.4 * u }}>{two(state.picks.length - hidden.length)}</span>
            </span>
            <span className="flex items-baseline" style={{ gap: '0.5em' }}>
              <Silk style={{ fontSize: Math.max(13, 2 * u) }}>In the pot</Silk>
              <span className="sf-plain" style={{ fontSize: 3.4 * u, color: AMBER }}>{two(pot)}</span>
            </span>
            {!narrow && <Clock size={4.4 * u} />}
          </span>
        </header>
        <div className="sf-dbl" />

        <main className="sfr-bd-main" style={{ gridTemplateColumns: narrow ? '1fr' : '54% minmax(0,1fr)', padding: `${Math.round(3 * u)}px ${pad}px`, gap: `${Math.round(3 * u)}px ${pad}px` }}>
          <section className="sfr-bd-cell" style={{ justifyContent: 'center', gap: '2.6vh' }}>
            <Silk style={{ fontSize: Math.max(14, 2.4 * u), color: AMBER }}>{turnTeam ? 'Now boarding' : 'Randomiser'}</Silk>
            <span className="sfr-dest-row" style={{ fontSize: heroF }}>
              {turnTeam && <Crest team={turnTeam} />}
              <FlapRow
                text={heroWord}
                length={heroWord.length}
                stagger={40}
                steps={5}
                weight={7}
                landedBg={turnTeam ? fillOf(turnTeam) : AMBER}
                landedInk={turnTeam ? teamInk(turnTeam) : DARK}
                label={turnTeam ? `${turnTeam.name} to open a pack` : 'Round complete'}
              />
            </span>
            <span className="sf-plain" style={{ fontSize: 4.2 * u, color: 'var(--ink)' }}>
              {turnTeam ? 'To open a pack' : `${shown.length} ${shown.length === 1 ? 'player' : 'players'} placed`}
            </span>
            {turnTeam && (
              <span className="flex items-center" style={{ gap: '1.4vw' }}>
                <span className="flex items-center" style={{ gap: '0.5em' }}>
                  <span style={{ fontSize: 6 * u }}>
                    <FlapRow text={two(openOf(turnTeam.id))} length={2} kind="digits" weight={7} ink={AMBER} label={`${openOf(turnTeam.id)} seats open`} />
                  </span>
                  <Silk style={{ fontSize: Math.max(14, 2.4 * u) }}>{openOf(turnTeam.id) === 1 ? 'Seat open' : 'Seats open'}</Silk>
                </span>
                {nextId && live.teamsById[nextId] && (
                  <span className="flex items-center" style={{ gap: '0.5em', fontSize: 3 * u }}>
                    <Silk style={{ fontSize: Math.max(14, 2.2 * u) }}>Then</Silk>
                    <Crest team={live.teamsById[nextId] as Team} />
                    <span className="sf-plain" style={{ color: 'var(--ink)' }}>{boardName(live.teamsById[nextId]?.name)}</span>
                  </span>
                )}
              </span>
            )}
          </section>

          <section className="sfr-bd-cell">
            <div className="sfr-tbl-row" style={{ gridTemplateColumns: `${rowF * 1.6}px ${rowF * 1.3}px minmax(0,1fr) ${tilesW(2) * rowF}px ${tilesW(statusLen) * rowF}px`, borderBottom: '4px double var(--line)', paddingBottom: '0.8vh' }}>
              <Silk>No</Silk>
              <span />
              <Silk>Departures</Silk>
              <Silk>Seats</Silk>
              <Silk style={{ justifySelf: 'end' }}>Status</Silk>
            </div>
            {state.order.map((id, i) => {
              const t = live.teamsById[id];
              if (!t) return null;
              const st = statusOf(id);
              return (
                <div
                  key={id}
                  className="sfr-tbl-row"
                  data-now={id === turnId ? '' : undefined}
                  data-full={st === 'FULL' ? '' : undefined}
                  style={{ gridTemplateColumns: `${rowF * 1.6}px ${rowF * 1.3}px minmax(0,1fr) ${tilesW(2) * rowF}px ${tilesW(statusLen) * rowF}px`, height: rowF * 1.9, paddingLeft: 8 }}
                >
                  <span className="sf-plain" style={{ fontSize: rowF * 0.8, color: 'var(--muted)' }}>{two(i + 1)}</span>
                  <span style={{ fontSize: rowF * 1.1, display: 'inline-flex' }}>
                    <Crest team={t} />
                  </span>
                  <span className="sf-plain truncate" style={{ fontSize: rowF, color: 'var(--ink)' }}>{boardName(t.name).slice(0, nameLen)}</span>
                  <span style={{ fontSize: rowF }}>
                    <FlapRow text={two(openOf(id))} length={2} kind="digits" weight={7} label={`${openOf(id)} open`} />
                  </span>
                  <span style={{ fontSize: rowF, justifySelf: 'end' }}>
                    <FlapRow text={st} length={statusLen} stagger={25} steps={4} weight={7} ink={st === 'BOARDING' ? AMBER : st === 'NEXT' ? 'var(--ink)' : 'var(--muted)'} label={st} />
                  </span>
                </div>
              );
            })}
          </section>
        </main>

        <div className="sf-dbl" />
        <section className="sfr-bd-cell" style={{ padding: `${Math.round(2 * u)}px ${pad}px ${Math.round(3 * u)}px`, gap: '1vh' }}>
          <Silk style={{ fontSize: Math.max(14, 2.2 * u) }}>Arrivals · picks so far</Silk>
          {arrivals.length === 0 ? (
            <span className="sf-plain" style={{ fontSize: 3.4 * u, color: 'var(--muted)', padding: '1vh 0' }}>No packs opened yet</span>
          ) : (
            arrivals.map(p => {
              const pl = players.get(p.player_id) ?? null;
              const t = live.teamsById[p.team_id];
              const sur = boardSurname(pl?.full_name, 12);
              return (
                <div
                  key={pickKey(state, p)}
                  className="sfr-tbl-row"
                  style={{ gridTemplateColumns: `${arrF * 2.4}px ${tilesW(12) * arrF}px ${tilesW(3) * arrF}px ${arrF * 1.2}px minmax(0,1fr)`, height: arrF * 1.7 }}
                >
                  <span className="sf-plain" style={{ fontSize: arrF * 0.8, color: 'var(--muted)' }}>{clockText(new Date(p.at))}</span>
                  <span style={{ fontSize: arrF }}>
                    <FlapRow text={sur} length={12} stagger={25} weight={7} label={pl?.full_name ?? 'Player'} />
                  </span>
                  <span style={{ fontSize: arrF }}>
                    <FlapRow text={POS_SHORT[(pl?.position ?? 'ALL_ROUNDER') as PlayerPosition]} length={3} weight={7} ink={AMBER} label="" />
                  </span>
                  <span style={{ fontSize: arrF * 1.05, display: 'inline-flex' }}>{t && <Crest team={t} />}</span>
                  <span className="sf-plain truncate" style={{ fontSize: arrF * 0.9, color: 'var(--ink)' }}>{boardName(t?.name)}</span>
                </div>
              );
            })
          )}
        </section>
      </motion.div>
    </ReducedCtx.Provider>
  );
};

/* ================================================================== squads board */

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/**
 * After the reveal: the full timetable. One departures panel per team, team name on team-colour
 * tiles, the squad by line (GK, DEF, MID, FWD), captain marked in amber.
 */
export const SolariSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { w: vw, h: vh } = useViewport();
  const reduced = usePrefersReducedMotion();
  const u = vh / 100;
  const teams = live.teams;
  const k = teams.length;
  const cols = vw < 700 ? 1 : k <= 3 ? Math.max(1, k) : k <= 4 ? 2 : k <= 6 ? 3 : k <= 8 ? 4 : 5;
  const rowsOfTeams = Math.max(1, Math.ceil(k / cols));
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const pad = Math.round(vw * 0.022);
  // The header grows to hold the Auction Wrapped badge (headerAside) with a margin.
  const headH = headerAside ? Math.max(9 * u, wrappedQrHeight(vh) + 16) : 9 * u;
  const blockH = (vh - headH - pad * 2 - 6) / rowsOfTeams;
  const blockW = (vw - pad * 2) / cols - pad;
  const rowH = Math.max(18, Math.min(4.4 * u, (blockH - 7 * u) / most));
  const f = rowH * 0.62;

  return (
    <ReducedCtx.Provider value={reduced}>
      <motion.div className="sfr-board sf-root" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }} data-squads-board="" data-aside={headerAside ? '' : undefined}>
        <header className="sfr-head" style={{ padding: `0 ${pad}px`, minHeight: headH }}>
          <span className="flex items-center" style={{ gap: '1.4vw' }}>
            <span style={{ fontSize: Math.min(4.6 * u, 52) }}>
              <FlapRow text="THE SQUADS" length={10} stagger={35} weight={7} ink={AMBER} label="The squads" />
            </span>
            <Silk style={{ fontSize: Math.max(14, 2.2 * u) }}>{live.tournament?.name ?? 'Timetable'}</Silk>
          </span>
          {headerAside ? (
            <span className="sfr-head-right">
              <Clock size={4.4 * u} />
              {headerAside}
            </span>
          ) : (
            <Clock size={4.4 * u} />
          )}
        </header>
        <div className="sf-dbl" />
        <main className="sfr-squads" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, padding: `${Math.round(2 * u)}px ${pad}px`, columnGap: pad, rowGap: Math.round(2.4 * u), overflow: vw < 700 ? 'auto' : undefined }}>
          {teams.map((t, ti) => {
            const members = sortMembers(((t.members ?? []) as Member[]).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }))).sort(
              (a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]
            );
            const word = boardName(t.name).slice(0, 16);
            const hf = fitTiles(blockW, word.length, 3.6 * u, 1.3);
            return (
              <section className="sfr-squad" key={t.id}>
                <span className="sfr-dest-row" style={{ fontSize: hf, paddingBottom: '0.8vh', borderBottom: '4px double var(--line)' }}>
                  <Crest team={t} />
                  <FlapRow text={word} length={word.length} delay={ti * 120} stagger={30} steps={5} weight={7} landedBg={fillOf(t)} landedInk={teamInk(t)} label={t.name} />
                </span>
                {members.map(m => (
                  <div className="sfr-squad-row" key={m.id} style={{ gridTemplateColumns: `${f * 2.4}px minmax(0,1fr) auto`, height: rowH }}>
                    <span className="sf-plain" style={{ fontSize: f * 0.8, color: AMBER }}>{POS_SHORT[(m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                    <span className="sf-plain" style={{ fontSize: f, color: 'var(--ink)' }}>{m.player?.full_name ?? 'Player'}</span>
                    <span className="sf-plain" style={{ fontSize: f * 0.8, color: AMBER }}>{m.assignment_type === 'captain' ? 'C' : ''}</span>
                  </div>
                ))}
              </section>
            );
          })}
        </main>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
