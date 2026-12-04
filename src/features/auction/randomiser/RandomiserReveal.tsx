import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, Team } from '@/types/database.types';
import { monogram, readableInk, teamFill, usePrefersReducedMotion, type LiveAuctionState } from '../live';
import { PlayerPhoto } from '../console/PlayerPhoto';
import { TeamCrest } from '../console/TeamCrest';
import { useThemeInk } from '../console/useThemeInk';
import { boardCounts, openSpots, revealTimings, useRandomiserReveals, type BoardTeam, type RandomAllocation } from './reveals';
import { playRevealCue } from './sfx';
import './randomiser.css';

/* ------------------------------------------------------------------ timeline */

/** Beats of one player's reveal, as fractions of the per-player time (4.5 s or 3 s). */
const STEPS = ['drop', 'charge', 'position', 'flood', 'flip', 'land', 'lit'] as const;
type Step = (typeof STEPS)[number];
const STEP_AT: Record<Step, number> = { drop: 0, charge: 0.11, position: 0.29, flood: 0.42, flip: 0.58, land: 0.78, lit: 0.93 };
const stepIdx = (s: Step) => STEPS.indexOf(s);
const atLeast = (s: Step, min: Step) => stepIdx(s) >= stepIdx(min);

/** Wait this long after the last new allocation before a run starts (rows can arrive in a few snapshots). */
const SETTLE_MS = 700;

type Phase = { kind: 'intro' } | { kind: 'reveal'; index: number } | { kind: 'summary' };

const POS_SHORT: Record<PlayerPosition, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
const POS_WORD: Record<PlayerPosition, string> = {
  GK: 'Goalkeeper',
  DEF: 'Defender',
  MID: 'Midfielder',
  FWD: 'Forward',
  ALL_ROUNDER: 'All-rounder',
};

function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? 'Player' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}

/** Deterministic 0..1 noise (sparks look random but don't jump between renders). */
const rand = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

interface TeamPaint {
  fill: string;
  second: string;
  ink: string;
}

function paintOf(team: Team | null | undefined, bg: string, darkInk: string): TeamPaint {
  if (!team) return { fill: '#3a3a3a', second: '#bbbbbb', ink: '#ffffff' };
  const fill = teamFill(team, bg);
  const second = fill === team.primary_color ? team.secondary_color || '#ffffff' : team.primary_color;
  return { fill, second, ink: readableInk(fill, darkInk) };
}

/* ------------------------------------------------------------------ root */

export interface RandomiserRevealProps {
  live: LiveAuctionState;
  /** Defaults to the OS / `?motion=reduce` setting. */
  reducedMotion?: boolean;
}

/**
 * Big-screen "pack opening" for randomiser runs: when the organiser randomly places the unsold
 * players, each one is revealed in turn (face-down card, position, team colours, flip, landing in
 * the team's open slot), with an open-spots board and a summary. Renders nothing otherwise.
 */
export const RandomiserReveal: React.FC<RandomiserRevealProps> = ({ live, reducedMotion }) => {
  const osReduced = usePrefersReducedMotion();
  const reduced = reducedMotion ?? osReduced;
  const { queue, dismiss } = useRandomiserReveals(live);
  const [run, setRun] = useState<RandomAllocation[] | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const [step, setStep] = useState<Step>('drop');
  const runRef = useRef<RandomAllocation[] | null>(null);
  runRef.current = run;

  // Start a run once the queue has settled; while a run is still revealing, late rows join it.
  useEffect(() => {
    if (!queue.length) return;
    if (!run) {
      const t = window.setTimeout(() => {
        setRun(queue.slice());
        setPhase({ kind: 'intro' });
        setStep('drop');
      }, SETTLE_MS);
      return () => window.clearTimeout(t);
    }
    if (phase.kind !== 'summary') {
      const have = new Set(run.map(a => a.key));
      const extra = queue.filter(a => !have.has(a.key));
      if (extra.length) setRun([...run, ...extra]);
    }
  }, [queue, run, phase.kind]);

  const finish = useCallback(() => {
    const r = runRef.current;
    if (r) dismiss(r.map(a => a.key));
    setRun(null);
  }, [dismiss]);

  const toSummary = useCallback(() => setPhase({ kind: 'summary' }), []);

  const count = run?.length ?? 0;
  const timings = revealTimings(count);
  const per = timings.perPlayer;

  // Phase clock.
  useEffect(() => {
    if (!run) return;
    if (phase.kind === 'intro') {
      playRevealCue('intro', run[0].key);
      const t = window.setTimeout(() => setPhase({ kind: 'reveal', index: 0 }), timings.intro);
      return () => window.clearTimeout(t);
    }
    if (phase.kind === 'summary') {
      playRevealCue('summary', run[0].key);
      const t = window.setTimeout(finish, timings.summary);
      return () => window.clearTimeout(t);
    }
    // reveal: step through the beats, then the next player (or the summary).
    const i = phase.index;
    const key = run[i]?.key;
    if (!key) {
      setPhase({ kind: 'summary' });
      return;
    }
    setStep('drop');
    const speed = per / 4500;
    const timers = STEPS.slice(1).map(s =>
      window.setTimeout(() => setStep(s), STEP_AT[s] * per)
    );
    timers.push(
      window.setTimeout(() => {
        const n = runRef.current?.length ?? 0;
        setPhase(i + 1 < n ? { kind: 'reveal', index: i + 1 } : { kind: 'summary' });
      }, per)
    );
    playRevealCue('drop', key, speed);
    return () => timers.forEach(t => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run === null, phase, per]);

  // Sound per beat.
  const current = run && phase.kind === 'reveal' ? run[phase.index] ?? null : null;
  useEffect(() => {
    if (!current || step === 'drop' || step === 'lit') return;
    playRevealCue(step, current.key, per / 4500);
  }, [step, current, per]);

  // Escape skips to the summary; on the summary it closes.
  useEffect(() => {
    if (!run) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (phase.kind === 'summary') finish();
      else toSummary();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, phase.kind, finish, toSummary]);

  return (
    <AnimatePresence>
      {run && (
        <RevealScreen
          key="rz"
          live={live}
          run={run}
          queue={queue}
          phase={phase}
          step={step}
          per={per}
          summaryMs={timings.summary}
          reduced={reduced}
        />
      )}
    </AnimatePresence>
  );
};

/* ------------------------------------------------------------------ screen */

interface ScreenProps {
  live: LiveAuctionState;
  run: RandomAllocation[];
  queue: RandomAllocation[];
  phase: Phase;
  step: Step;
  per: number;
  summaryMs: number;
  reduced: boolean;
}

const RevealScreen: React.FC<ScreenProps> = ({ live, run, queue, phase, step, per, summaryMs, reduced }) => {
  const { bg, darkInk } = useThemeInk();
  const light = darkInk === bg ? readCssVar('--ink', '#ffffff') : bg;
  const maxSquad = live.settings?.max_squad_size ?? 10;

  // How many of this run have landed in their slot.
  const landed =
    phase.kind === 'summary' ? run.length : phase.kind === 'intro' ? 0 : phase.index + (atLeast(step, 'lit') ? 1 : 0);
  const current = phase.kind === 'reveal' ? run[phase.index] ?? null : null;

  const { board, slotIndex, before } = useMemo(() => {
    const revealed = run.slice(0, landed);
    const done = new Set(revealed.map(a => a.key));
    const pending = queue.filter(a => !done.has(a.key));
    const board = boardCounts(live.teams, maxSquad, pending, revealed);
    // The current player's destination slot: the team's first empty slot before this player lands.
    let slotIndex = -1;
    if (current && phase.kind === 'reveal') {
      const earlier = run.slice(0, phase.index);
      const earlierKeys = new Set(earlier.map(a => a.key));
      const prior = boardCounts(live.teams, maxSquad, queue.filter(a => !earlierKeys.has(a.key)), earlier);
      slotIndex = prior.find(b => b.team.id === current.teamId)?.filled ?? -1;
    }
    const before = boardCounts(live.teams, maxSquad, queue, []);
    return { board, slotIndex, before };
  }, [run, landed, queue, live.teams, maxSquad, current, phase]);

  const team = current ? live.teamsById[current.teamId] ?? null : null;
  const paint = paintOf(team, darkInk, darkInk);
  const showTeam = current !== null && atLeast(step, 'flood');

  const style = {
    '--rz-dark': darkInk,
    '--rz-light': light,
    '--rz-team': paint.fill,
    '--rz-team-2': paint.second,
    '--rz-team-ink': paint.ink,
    ...(showTeam ? { '--rz-glow': paint.second } : {}),
  } as React.CSSProperties;

  const lastLanded = landed > 0 && phase.kind === 'reveal' ? run[landed - 1] : null;

  return (
    <motion.div
      className="rz-root"
      style={style}
      data-step={phase.kind === 'reveal' ? step : phase.kind}
      data-reduced={reduced ? '' : undefined}
      data-randomiser=""
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduced ? 0.25 : 0.4 } }}
      exit={{ opacity: 0, transition: { duration: 0.5 } }}
      role="dialog"
      aria-label="Randomiser"
      aria-live="polite"
    >
      <div className="rz-layer rz-vignette" />
      <motion.div
        className="rz-layer rz-flood"
        initial={false}
        animate={{ opacity: showTeam ? 1 : 0 }}
        transition={{ duration: showTeam ? (reduced ? 0.3 : 0.55) : 0.25 }}
      />
      <div className="rz-layer rz-rays" />

      <header className="rz-head">
        <span className="rz-tag rz-display">Randomiser</span>
        <div className="rz-progress" aria-hidden>
          {run.map((a, i) => (
            <i key={a.key} data-on={i < landed ? '' : undefined} />
          ))}
        </div>
        <span className="rz-count rz-display" aria-label={`${Math.min(landed, run.length)} of ${run.length} placed`}>
          {phase.kind === 'reveal' ? phase.index + 1 : phase.kind === 'summary' ? run.length : 0}
          <small> / {run.length}</small>
        </span>
      </header>

      <div className="rz-stage">
        <AnimatePresence>
          {phase.kind === 'intro' && <Intro key="intro" count={run.length} open={openSpots(before)} reduced={reduced} />}
        </AnimatePresence>
        {phase.kind === 'reveal' && current && (
          <PlayerReveal key={current.key} alloc={current} team={team} step={step} per={per} slotIndex={slotIndex} reduced={reduced} />
        )}
        <AnimatePresence>
          {phase.kind === 'summary' && (
            <Summary key="summary" run={run} teamsById={live.teamsById} bg={darkInk} darkInk={darkInk} ms={summaryMs} reduced={reduced} />
          )}
        </AnimatePresence>
      </div>

      <Board
        board={board}
        bg={bg}
        darkInk={darkInk}
        target={showTeam && current && !atLeast(step, 'lit') ? { teamId: current.teamId, slot: slotIndex } : null}
        lit={lastLanded ? { teamId: lastLanded.teamId, key: lastLanded.key } : null}
      />
    </motion.div>
  );
};

function readCssVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{ count: number; open: number; reduced: boolean }> = ({ count, open, reduced }) => (
  <motion.div
    className="rz-intro"
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0, transition: { duration: 0.2 } }}
  >
    <div className="rz-fan" aria-hidden>
      {[-2, -1, 0, 1, 2].map(n => (
        <motion.div
          key={n}
          initial={reduced ? { opacity: 0 } : { rotate: 0, y: '-40vh', opacity: 0 }}
          animate={reduced ? { opacity: 1 } : { rotate: n * 11, y: 0, opacity: 1, x: `${n * 8}%` }}
          transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 260, damping: 20, delay: 0.1 + (n + 2) * 0.07 }}
        >
          <CardBack small />
        </motion.div>
      ))}
    </div>
    <motion.div
      className="rz-intro-title rz-display"
      initial={reduced ? { opacity: 0 } : { scale: 1.8, opacity: 0, letterSpacing: '0.4em' }}
      animate={reduced ? { opacity: 1 } : { scale: 1, opacity: 1, letterSpacing: '0.02em' }}
      transition={reduced ? { duration: 0.3 } : { duration: 0.55, ease: [0.2, 0.9, 0.1, 1], delay: 0.35 }}
    >
      Random<em>iser</em>
    </motion.div>
    <motion.div
      className="rz-intro-sub rz-display"
      initial={{ opacity: 0, y: reduced ? 0 : 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: reduced ? 0.2 : 0.9 }}
    >
      <b>{count}</b> {count === 1 ? 'player' : 'players'} · filling <b>{open}</b> open {open === 1 ? 'spot' : 'spots'}
    </motion.div>
  </motion.div>
);

/* ------------------------------------------------------------------ one player */

interface PlayerRevealProps {
  alloc: RandomAllocation;
  team: Team | null;
  step: Step;
  per: number;
  slotIndex: number;
  reduced: boolean;
}

const SPARKS = 28;

const PlayerReveal: React.FC<PlayerRevealProps> = ({ alloc, team, step, per, slotIndex, reduced }) => {
  const player: Player | null = alloc.player;
  const pos = (player?.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first, last } = splitName(player?.full_name);
  const flyRef = useRef<HTMLDivElement>(null);
  const k = per / 4500;
  const flipped = atLeast(step, 'flip');

  // Landing: the card shrinks and flies into the team's open slot on the board.
  useLayoutEffect(() => {
    if (step !== 'land' || reduced) return;
    const el = flyRef.current;
    if (!el) return;
    const target = document.querySelector<HTMLElement>(`[data-rz-slot="${alloc.teamId}:${slotIndex}"]`);
    const from = el.getBoundingClientRect();
    if (!target || !from.width) {
      const c = animate(el, { scale: [1, 0.4], opacity: [1, 0], y: [0, 200] }, { duration: 0.5 * k, delay: 0.25 * k, ease: [0.5, 0, 0.75, 0] });
      return () => c.stop();
    }
    const to = target.getBoundingClientRect();
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const s = Math.max(0.04, (to.height * 2.2) / from.height);
    const c = animate(
      el,
      { x: [0, 0, dx], y: [0, -from.height * 0.06, dy], scale: [1, 1.04, s], rotate: [0, -3, 8], opacity: [1, 1, 0] },
      { duration: 0.5 * k, delay: 0.15 * k, ease: [0.55, 0, 0.3, 1], times: [0, 0.22, 1] }
    );
    return () => c.stop();
  }, [step, reduced, alloc.teamId, slotIndex, k]);

  return (
    <>
      {/* left: position (first clue) */}
      <div className="rz-pos">
        <AnimatePresence>
          {atLeast(step, 'position') && (
            <motion.div
              initial={reduced ? { opacity: 0 } : { opacity: 0, x: -60, scale: 1.4 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 420, damping: 22 }}
            >
              <div className="rz-label">Position</div>
              <div className="rz-pos-badge rz-display">{POS_SHORT[pos]}</div>
              <div className="rz-pos-word rz-display">{POS_WORD[pos]}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* centre: the card */}
      <div className="rz-cardslot">
        {!reduced && (
          <Sparks mode={atLeast(step, 'flip') ? 'out' : atLeast(step, 'charge') ? 'in' : null} burstKey={flipped ? 'flip' : 'charge'} />
        )}
        <div className="rz-fly" ref={flyRef}>
          <motion.div
            className="rz-drop"
            initial={reduced ? { opacity: 0 } : { y: '-75vh', rotate: -14, scale: 0.8, opacity: 0 }}
            animate={reduced ? { opacity: 1 } : { y: 0, rotate: 0, scale: 1, opacity: 1 }}
            transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 300, damping: 21, mass: 1 }}
          >
            <div className="rz-glowwrap">
              {reduced ? (
                <>
                  <motion.div className="rz-flip" animate={{ opacity: flipped ? 0 : 1 }} transition={{ duration: 0.35 }}>
                    <CardBack />
                  </motion.div>
                  <motion.div className="rz-flip" initial={{ opacity: 0 }} animate={{ opacity: flipped ? 1 : 0 }} transition={{ duration: 0.35 }}>
                    <CardFront player={player} pos={pos} team={team} first={first} last={last} />
                  </motion.div>
                </>
              ) : (
                <motion.div
                  className="rz-flip"
                  initial={false}
                  animate={{ rotateY: flipped ? 180 : 0, scale: flipped ? [1, 1.12, 1] : 1 }}
                  transition={{ duration: 0.75 * Math.max(0.75, k), ease: [0.3, 1.4, 0.4, 1] }}
                >
                  <CardBack />
                  <CardFront player={player} pos={pos} team={team} first={first} last={last} />
                </motion.div>
              )}
            </div>
          </motion.div>
        </div>
      </div>

      {/* right: destination team (colours flood in at the same beat) */}
      <div className="rz-team">
        <AnimatePresence>
          {atLeast(step, 'flood') && team && (
            <motion.div
              initial={reduced ? { opacity: 0 } : { opacity: 0, x: 60, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={reduced ? { duration: 0.3 } : { type: 'spring', stiffness: 380, damping: 24 }}
            >
              <div className="rz-label">Joins</div>
              <div className="rz-team-crest rz-display">
                {team.logo_url ? <img src={team.logo_url} alt="" draggable={false} /> : monogram(team.name)}
              </div>
              <div className="rz-team-name rz-display">{team.name}</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* landing banner */}
      <AnimatePresence>
        {atLeast(step, 'land') && team && (
          <motion.div
            className="rz-banner rz-display"
            initial={reduced ? { opacity: 0, x: '-50%' } : { opacity: 0, y: 40, x: '-50%', scaleX: 1.4 }}
            animate={{ opacity: 1, y: 0, x: '-50%', scaleX: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? { duration: 0.25 } : { type: 'spring', stiffness: 500, damping: 30 }}
            style={{ translate: 'none' }}
          >
            <span className="rz-arrow">→</span>
            <span>{team.name}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

const CardBack: React.FC<{ small?: boolean }> = ({ small }) => (
  <div className="rz-face rz-back" data-small={small ? '' : undefined}>
    <span className="rz-back-mark rz-display">?</span>
    {!small && <span className="rz-back-word rz-label">Randomiser</span>}
  </div>
);

const CardFront: React.FC<{ player: Player | null; pos: PlayerPosition; team: Team | null; first: string; last: string }> = ({
  player,
  pos,
  team,
  first,
  last,
}) => (
  <div className="rz-face rz-front">
    <PlayerPhoto player={player} className="rz-front-photo" />
    <span className="rz-front-pos rz-display">{POS_SHORT[pos]}</span>
    {team && (
      <span className="rz-front-crest">
        <TeamCrest team={team} size={44} />
      </span>
    )}
    <div className="rz-front-name">
      {first && <div className="rz-front-first rz-display">{player?.nickname ? `“${player.nickname}”` : first}</div>}
      <div className="rz-front-last rz-display">{last}</div>
    </div>
    {team && <div className="rz-front-team rz-label">{team.name}</div>}
  </div>
);

const Sparks: React.FC<{ mode: 'in' | 'out' | null; burstKey: string }> = ({ mode, burstKey }) => {
  if (!mode) return null;
  return (
    <div className="rz-sparks" data-mode={mode} key={burstKey} aria-hidden>
      {Array.from({ length: SPARKS }, (_, i) => {
        const r1 = rand(i, mode === 'in' ? 1 : 2);
        const r2 = rand(i, 3);
        const style = {
          '--a': `${(i / SPARKS) * 360 + r1 * 12}deg`,
          '--r': mode === 'in' ? `${28 + r2 * 22}vh` : `${32 + r2 * 40}vh`,
          '--s': `${4 + Math.round(r1 * 7)}px`,
          '--d': mode === 'in' ? `${0.7 + r2 * 0.5}s` : `${0.8 + r2 * 0.7}s`,
          '--delay': mode === 'in' ? `${r1 * 0.8}s` : `${r2 * 0.08}s`,
          '--c': i % 3 === 0 ? '#ffffff' : undefined,
        } as React.CSSProperties;
        return <i className="rz-spark" key={i} style={style} />;
      })}
    </div>
  );
};

/* ------------------------------------------------------------------ board */

interface BoardProps {
  board: BoardTeam[];
  bg: string;
  darkInk: string;
  target: { teamId: string; slot: number } | null;
  lit: { teamId: string; key: string } | null;
}

function boardCols(n: number): number {
  if (n <= 5) return Math.max(1, n);
  if (n <= 10) return Math.ceil(n / 2);
  return Math.ceil(n / 3);
}

const Board: React.FC<BoardProps> = ({ board, bg, darkInk, target, lit }) => {
  const open = openSpots(board);
  return (
    <div className="rz-board">
      <div className="rz-board-head rz-label">
        <span>Squads</span>
        <span>
          <b>{open}</b> open {open === 1 ? 'spot' : 'spots'}
        </span>
      </div>
      <div className="rz-grid" style={{ '--rz-cols': boardCols(board.length) } as React.CSSProperties}>
        {board.map(b => {
          const p = paintOf(b.team, bg, darkInk);
          const isTarget = target?.teamId === b.team.id;
          const isLit = lit?.teamId === b.team.id;
          return (
            <div
              key={b.team.id}
              className="rz-tile"
              data-target={isTarget ? '' : undefined}
              data-full={b.filled >= b.slots && !isTarget && !isLit ? '' : undefined}
            >
              <span className="rz-tile-crest">
                <TeamCrest team={b.team} size={34} />
              </span>
              <span className="rz-tile-name">{b.team.name}</span>
              <span className="rz-tile-count">
                <b>{b.filled}</b>/{b.slots}
              </span>
              <div className="rz-pips" style={{ '--pip': p.fill } as React.CSSProperties}>
                {Array.from({ length: b.slots }, (_, i) => {
                  const filled = i < b.filled;
                  return (
                    <i
                      key={isLit && i === b.filled - 1 ? `lit-${lit?.key}` : i}
                      className="rz-pip"
                      data-rz-slot={`${b.team.id}:${i}`}
                      data-empty={!filled ? '' : undefined}
                      data-next={isTarget && i === target?.slot && !filled ? '' : undefined}
                      data-lit={isLit && i === b.filled - 1 ? '' : undefined}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ summary */

interface SummaryProps {
  run: RandomAllocation[];
  teamsById: Record<string, Team>;
  bg: string;
  darkInk: string;
  ms: number;
  reduced: boolean;
}

const Summary: React.FC<SummaryProps> = ({ run, teamsById, bg, darkInk, ms, reduced }) => {
  const groups = useMemo(() => {
    const by = new Map<string, RandomAllocation[]>();
    for (const a of run) by.set(a.teamId, [...(by.get(a.teamId) ?? []), a]);
    return [...by.entries()].map(([teamId, list]) => ({ team: teamsById[teamId] ?? null, teamId, list }));
  }, [run, teamsById]);
  const n = groups.length;
  const cols = n <= 4 ? Math.max(1, n) : n <= 6 ? 3 : 4;
  return (
    <motion.div
      className="rz-summary"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      <motion.div
        className="rz-summary-title rz-display"
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.3 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, ease: [0.2, 0.9, 0.1, 1] }}
      >
        {run.length} {run.length === 1 ? 'player' : 'players'} <em>placed</em>
      </motion.div>
      <div className="rz-summary-grid" style={{ '--rz-scols': cols } as React.CSSProperties}>
        {groups.map((g, gi) => {
          const p = paintOf(g.team, bg, darkInk);
          return (
            <motion.div
              key={g.teamId}
              className="rz-sum-team"
              style={{ '--sum-fill': p.fill } as React.CSSProperties}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: reduced ? 0 : 0.15 + gi * 0.06 }}
            >
              <div className="rz-sum-head rz-display">
                <TeamCrest team={g.team} size={30} />
                <span>{g.team?.name ?? 'Team'}</span>
              </div>
              {g.list.slice(0, 6).map(a => (
                <div className="rz-sum-row" key={a.key}>
                  <span className="rz-chip">{POS_SHORT[(a.player?.position ?? 'ALL_ROUNDER') as PlayerPosition]}</span>
                  <span>{a.player?.full_name ?? 'Player'}</span>
                </div>
              ))}
              {g.list.length > 6 && <div className="rz-sum-row rz-hint">+{g.list.length - 6} more</div>}
            </motion.div>
          );
        })}
      </div>
      <div className="rz-timer" aria-hidden>
        <motion.i initial={{ scaleX: 1 }} animate={{ scaleX: 0 }} transition={{ duration: ms / 1000, ease: 'linear' }} />
      </div>
    </motion.div>
  );
};

export default RandomiserReveal;
