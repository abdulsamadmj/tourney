import React from 'react';
import { motion } from 'motion/react';
import type { Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import type { RandomiserBoardProps, SquadsBoardProps } from '@/features/auction/rounds/contract';
import { currentTurnTeam } from '@/features/auction/rounds/contract';
import { pickKey } from '@/features/auction/rounds/picks';
import { lineOf } from '@/features/auction/rounds/formation';
import { sortMembers } from '@/features/auction/rounds/SquadReveal';
import { POS_SHORT, useViewport } from '@/features/auction/rounds/shared';
import { Digits, Roundel, nameK, shortName, splitName } from '../shared';
import { chase, scarfVars } from './bits';
import { boardCounts } from './layout';
import './rounds.css';
import { isCaptainMember } from '@/lib/teamCaptain';

type Member = TeamMember & { player?: Player };

const membersOf = (team: Team | null | undefined, players: Map<string, Player>): Member[] =>
  (team?.members ?? []).map(m => ({ ...m, player: m.player ?? players.get(m.player_id) }));

/**
 * Home Colours randomiser board, on the stage's three bands: the latest picks stream and the last
 * pick's photo above; the hero band in the colour of the team on turn ("to open a pack"); the turn
 * order as the purse ribbon, the team on turn's cell filled with its colour.
 */
export const HomeRandomiserBoard: React.FC<RandomiserBoardProps> = ({ live, state, players, queued, maxSquad }) => {
  const { filled, openOf, nextId, left, shown } = boardCounts(live, state, queued, maxSquad);
  const turnId = currentTurnTeam(state);
  const turnTeam = turnId ? live.teamsById[turnId] ?? null : null;
  const paint = scarfVars(turnTeam);
  const last = shown[0] ?? null;
  const lastPlayer = last ? players.get(last.player_id) ?? null : null;
  const lastTeam = last ? live.teamsById[last.team_id] ?? null : null;
  const lastName = splitName(lastPlayer?.full_name);
  const heroChase = chase(false, 360);
  // Portrait phones (same test as the stage): photo on top, hero band, the picks under it, the
  // turn order as a 3-column grid (the stage's portrait purses).
  const { w: vw, h: vh } = useViewport();
  const port = vw / Math.max(1, vh) < 0.9;
  // Landscape phones: same layout, small type floored so it stays readable.
  const short = !port && vh < 560;

  const stream = (
    <div className="hcr-rb-stream">
      <span className="hcr-label">Latest picks</span>
      {shown.length === 0 ? (
        <div className="hcr-rb-row" data-top="">
          <span className="hcr-rb-rowname">No packs opened yet</span>
        </div>
      ) : (
        shown.slice(0, port ? 3 : 5).map((p, i) => {
          const pl = players.get(p.player_id) ?? null;
          const t = live.teamsById[p.team_id];
          return (
            <motion.div
              key={pickKey(state, p)}
              className="hcr-rb-row"
              data-top={i === 0 ? '' : undefined}
              initial={i === 0 ? { opacity: 0 } : false}
              animate={{ opacity: 1 }}
              transition={{ duration: 0 }}
            >
              <Roundel team={t} className="hcr-rb-rowcrest" />
              <span className="hcr-rb-rowname">{port ? pl?.full_name ?? 'Player' : shortName(pl?.full_name)}</span>
              <span className="hcr-rb-rowpos">{POS_SHORT[(pl?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
            </motion.div>
          );
        })
      )}
    </div>
  );

  return (
    <motion.div
      className="hcr hcr-board hcr-rb"
      data-layout={port ? 'port' : undefined}
      data-short={short ? '' : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      data-randomiser-board=""
    >
      <div className="hcr-rb-upper">
        <header className="hcr-head">
          <span className="hcr-word">Randomiser round</span>
          <span className="hcr-live">
            <i />
            Live
          </span>
          <span className="hcr-label hcr-head-right">
            Lap {state.round}
            <span className="hcr-rb-packs">
              {' '}
              · {state.picks.length} {state.picks.length === 1 ? 'pack' : 'packs'} opened
            </span>{' '}
            · {left} in the pot
          </span>
        </header>

        <div className="hcr-rb-photo">
          {lastPlayer ? (
            <>
              {lastPlayer.photo_url ? <img src={lastPlayer.photo_url} alt="" draggable={false} /> : <div className="hcr-photo-fallback">{(lastPlayer.full_name || '?').charAt(0)}</div>}
              <div className="hcr-po-grade" />
              <div className="hcr-rb-lastname">
                <span className="hcr-label">Last pick · {lastTeam?.name ?? ''}</span>
                {lastName.first && <span className="hcr-po-first">{lastName.first}</span>}
                <span className="hcr-po-last" style={{ '--k': nameK(lastName.last, 8, 11) } as React.CSSProperties}>
                  {lastName.last}
                </span>
              </div>
            </>
          ) : (
            <div className="hcr-po-q">
              <span>?</span>
            </div>
          )}
        </div>

        {!port && stream}
      </div>

      <div className="hcr-rb-hero" style={paint.style}>
        {state.done || !turnTeam ? (
          <div className="hcr-rb-heroin">
            <span className="hcr-rb-heroname">Round complete</span>
            <span className="hcr-label hcr-rb-heroright">
              {state.picks.length} {state.picks.length === 1 ? 'player' : 'players'} placed
            </span>
          </div>
        ) : (
          <div key={turnTeam.id} className={`hcr-rb-heroin hcr-rb-lit ${heroChase.className}`} style={heroChase.style}>
            <Roundel team={turnTeam} ring className="hcr-rb-herocrest" />
            <div className="hcr-rb-herotext">
              <span className="hcr-rb-heroname" style={{ '--k': nameK(turnTeam.name, 14, 19) } as React.CSSProperties}>
                {turnTeam.name}
              </span>
              <span className="hcr-rb-heroto">To open a pack</span>
            </div>
            <div className="hcr-rb-open">
              <span>Open slots</span>
              <b>
                <Digits value={String(openOf(turnTeam.id))} />
              </b>
            </div>
          </div>
        )}
      </div>

      {port && stream}

      <div className="hcr-rb-ribbon" style={{ '--cells': Math.max(1, state.order.length) } as React.CSSProperties}>
        {state.order.map(id => {
          const t = live.teamsById[id];
          if (!t) return null;
          const now = id === turnId;
          const open = openOf(id);
          const cell = scarfVars(t);
          return (
            <div key={id} className="hcr-rb-cell" data-now={now ? '' : undefined} data-full={open === 0 ? '' : undefined} style={now ? cell.style : undefined}>
              <Roundel team={t} ring={now} className="hcr-rb-cellcrest" />
              <span className="hcr-rb-cellnum">
                <Digits value={String(filled(id))} />
                <small>/{maxSquad}</small>
              </span>
              <span className="hcr-rb-cellstate">{now ? 'Now' : id === nextId ? 'Next' : open === 0 ? 'Full' : ''}</span>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
};

const LINE_RANK = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Home Colours final squads: one column per team, headed by its colour band, rows banded. */
export const HomeSquadsBoard: React.FC<SquadsBoardProps> = ({ live, players, headerAside }) => {
  const { w: vw, h: vh } = useViewport();
  // Portrait phones: one team per block in a single scrolling column (six columns don't fit).
  const port = vw / Math.max(1, vh) < 0.9;
  const short = !port && vh < 560;
  const teams = live.teams;
  const n = teams.length;
  const cols = n <= 6 ? Math.max(1, n) : n <= 8 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(n / cols));
  const most = Math.max(1, ...teams.map(t => t.members?.length ?? 0));
  const colH = (vh * 0.86) / rows;
  const rowH = Math.max(16, Math.min(vh * 0.062, (colH - vh * 0.14) / most));
  return (
    <motion.div
      className="hcr hcr-board hcr-sb"
      data-layout={port ? 'port' : undefined}
      data-short={short ? '' : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      data-squads-board=""
      data-aside={headerAside ? '' : undefined}
    >
      <header className="hcr-sb-head">
        <span className="hcr-sb-title">The squads</span>
        {headerAside ? (
          <span className="hcr-sb-right">
            <span className="hcr-label">{live.tournament?.name ?? ''}</span>
            {headerAside}
          </span>
        ) : (
          <span className="hcr-label">{live.tournament?.name ?? ''}</span>
        )}
      </header>
      <div className="hcr-sb-grid" style={port ? undefined : ({ '--cols': cols, '--row-h': `${rowH}px` } as React.CSSProperties)}>
        {teams.map((t, ti) => {
          const paint = scarfVars(t);
          const members = sortMembers(membersOf(t, players)).sort((a, b) => LINE_RANK[lineOf(a.player?.position)] - LINE_RANK[lineOf(b.player?.position)]);
          const c = chase(false, 360, ti * 120, 12, 'down');
          return (
            <section key={t.id} className={`hcr-sb-team ${c.className}`} style={{ ...paint.style, ...c.style }}>
              <div className="hcr-sb-band">
                <Roundel team={t} ring className="hcr-sb-crest" />
                <span className="hcr-sb-name">{t.name}</span>
                <b>{members.length}</b>
              </div>
              <ul>
                {members.map(m => (
                  <li key={m.id}>
                    <span className="hcr-sb-pos">{POS_SHORT[(m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                    <span className="hcr-sb-pname">{m.player?.full_name ?? 'Player'}</span>
                    {isCaptainMember(m, t) && <span className="hcr-sb-cap">C</span>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </motion.div>
  );
};
