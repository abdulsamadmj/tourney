import React, { useContext, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Player, Team } from '@/types/database.types';
import { memberCount, monogram, readableInk, teamFill, useCountdown, walletLeft } from '../../live';
import { BlankCtx, CrestTile, FlapRow, boardName, later } from './Flap';
import { DotPhoto } from './DotPhoto';

export const BG_HEX = '#0C0B09';
export const INK_DIM = 'var(--sf-ink-dim)';
export const AMBER = 'var(--accent)';

export const teamInk = (t: Team) => readableInk(teamFill(t, BG_HEX), BG_HEX);
export const fillOf = (t: Team) => teamFill(t, BG_HEX);

/**
 * Crest. `active` (leader, buyer): full team-colour tile. Resting: a black flap tile with
 * paper-white initials and a 6px team-colour bar on its left edge, so the board stays monochrome.
 */
export function Crest({ team, active = true, className, style }: { team: Team; active?: boolean; className?: string; style?: React.CSSProperties }) {
  const fill = fillOf(team);
  if (!active) {
    return (
      <CrestTile
        label={monogram(team.name)}
        fill="var(--flap)"
        ink="var(--ink)"
        className={className}
        style={{ boxShadow: `inset 6px 0 0 ${fill}`, ...style }}
      />
    );
  }
  const edge = fill !== team.primary_color ? team.primary_color : undefined;
  return <CrestTile label={monogram(team.name)} fill={fill} ink={teamInk(team)} edge={edge} className={className} style={style} />;
}

export const pad4 = (n: number | null | undefined) => (n == null ? '' : String(Math.max(0, Math.round(n))).slice(-4).padStart(4, ' '));
/** Bid tiles: at least three, right-aligned, leading tiles blank like a real board. */
export function bidText(n: number | null | undefined): { text: string; len: number } {
  const s = n == null ? '' : String(Math.max(0, Math.round(n)));
  const len = Math.max(3, s.length);
  return { text: s.padStart(len, ' '), len };
}
export const two = (n: number) => String(Math.max(0, n)).padStart(2, '0');

const POS: Record<string, string> = { ALL_ROUNDER: 'UTL', GOALKEEPER: 'GK' };
export const posLabel = (p: string | null | undefined) => (p ? POS[p] ?? p.toUpperCase() : '');

const STAT_LABEL: Record<string, string> = { pace: 'PAC', shooting: 'SHO', passing: 'PAS', defense: 'DEF', defending: 'DEF', physical: 'PHY', dribbling: 'DRI' };
export function statList(p: Player | null | undefined): [string, number][] {
  if (!p?.stats) return [];
  return Object.entries(p.stats)
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .slice(0, 5)
    .map(([k, v]) => [STAT_LABEL[k] ?? k.slice(0, 3).toUpperCase(), v as number]);
}

/** Split a name into at most two board lines (first word on row 1, the rest on row 2). */
export function nameLines(full: string, minCols = 0): { lines: string[]; cols: number } {
  const words = full.toUpperCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [''], cols: Math.max(minCols, 1) };
  const lines = words.length === 1 ? [words[0]] : [words[0], words.slice(1).join(' ')];
  const longest = Math.max(...lines.map(l => Array.from(l).length));
  return { lines, cols: Math.max(minCols, longest) };
}

// ------------------------------------------------------------------ photo
export const Photo: React.FC<{ player: Player | null; grey?: boolean; className?: string; style?: React.CSSProperties; reduced: boolean }> = ({
  player,
  grey,
  className,
  style,
  reduced,
}) => (
  <div className={`sf-photo ${className ?? ''}`} style={style} data-grey={grey ? '' : undefined}>
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={player?.id ?? 'none'}
        className="absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.18, ease: 'linear' } }}
        exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.12, ease: 'linear' } }}
      >
        {player?.photo_url ? (
          <DotPhoto src={player.photo_url} alt={player.full_name} grey={grey} />
        ) : player ? (
          <div className="sf-photo-mono">
            <span style={{ fontSize: 'clamp(40px, 14vh, 160px)' }}>{monogram(player.full_name)}</span>
          </div>
        ) : null}
      </motion.div>
    </AnimatePresence>
  </div>
);

// ------------------------------------------------------------------ timer
function useLeft(endsAt: number | null, held: boolean) {
  const live = useCountdown(held ? null : endsAt);
  const frozen = useRef<number | null>(null);
  if (!held) frozen.current = live;
  return held ? frozen.current : live;
}

/**
 * Segments, one per second. Lit segments are paper white; the last 10s turn amber; the last 5s
 * blink off 90ms each second. Held: a hazard pattern of alternating amber and unlit segments.
 */
export const TimerSegs: React.FC<{ endsAt: number | null; total: number; held: boolean; reduced: boolean }> = ({ endsAt, total, held, reduced }) => {
  const left = useLeft(endsAt, held);
  const n = Math.max(10, Math.min(60, total || 30));

  const prevEnd = useRef(endsAt);
  const [refill, setRefill] = useState(0);
  useEffect(() => {
    const p = prevEnd.current;
    prevEnd.current = endsAt;
    if (reduced || endsAt == null || p == null || endsAt <= p + 200) return;
    setRefill(r => r + 1);
    return later(470 + n * 8 + 60, () => setRefill(0));
  }, [endsAt, reduced, n]);

  const lit = left == null ? 0 : Math.ceil(left - 0.001);
  const late = left != null && left <= 10;
  const blink = !held && left != null && left > 0 && left <= 5 && left % 1 > 0.91;
  return (
    <div
      className="sf-segs h-full"
      style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
      data-late={late ? '' : undefined}
      data-blink={blink ? '' : undefined}
      data-held={held ? '' : undefined}
      role="timer"
      aria-label={held ? 'Clock held' : left == null ? 'No clock' : `${Math.ceil(left)} seconds left`}
    >
      {Array.from({ length: n }, (_, i) => (
        <span
          key={i}
          className="sf-seg"
          data-on={i < lit ? '' : undefined}
          data-refill={refill && i < lit ? '' : undefined}
          style={refill ? { animationDelay: `${470 + i * 8}ms` } : undefined}
        />
      ))}
    </div>
  );
};

/** The clock on flaps: four digit tiles and a colon tile. */
export const ClockTiles: React.FC<{ endsAt: number | null; held: boolean; wave?: [number, number] }> = ({ endsAt, held, wave }) => {
  const left = useLeft(endsAt, held);
  const blank = useContext(BlankCtx);
  const s = left == null || blank ? null : Math.ceil(left - 0.001);
  const late = s != null && s <= 10;
  const text = s == null ? '' : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
  return (
    <FlapRow
      text={text}
      length={5}
      kind="digits"
      steps={0}
      stagger={0}
      ink={held ? 'var(--muted)' : late ? AMBER : 'var(--ink)'}
      weight={6}
      wave={wave}
      label={s == null ? 'No clock' : `${s} seconds`}
    />
  );
};

// ------------------------------------------------------------------ leader plate
/**
 * Leader: crest plus two rows of name tiles. A new leader flips straight over the old name
 * (no blank gap). `held` flips the panel to HELD in amber.
 */
export const LeaderPlate: React.FC<{ team: Team | null; cols: number; held?: boolean; blankWave?: [number, number]; emptyText?: string }> = ({
  team,
  cols,
  held,
  blankWave,
  emptyText = 'NO BIDS YET',
}) => {
  const text = held ? 'HELD' : team ? boardName(team.name) : emptyText;
  const lines = held ? ['HELD', ''] : nameLines(text, cols).lines;
  const common = {
    length: cols,
    wave: blankWave,
    stagger: 30,
    steps: 0,
    ink: held ? AMBER : team ? 'var(--ink)' : INK_DIM,
    weight: 7 as const,
  };
  return (
    <span className="flex items-start min-w-0" style={{ gap: '0.22em' }} role="img" aria-label={held ? 'Auction held' : team ? `Leader ${team.name}` : emptyText}>
      {team && !held ? (
        <Crest team={team} />
      ) : (
        <span className="inline-block shrink-0" style={{ width: '1em', height: '1em', background: 'var(--flap)', borderRadius: 2 }} />
      )}
      <span className="flex flex-col" style={{ gap: '0.07em' }}>
        <FlapRow {...common} text={lines[0] ?? ''} delay={60} label="" />
        <FlapRow {...common} text={lines[1] ?? ''} delay={120} label="" />
      </span>
    </span>
  );
};

// ------------------------------------------------------------------ budgets
export interface HoldBudget {
  teamId: string;
  price: number;
  until: number;
}

/** Hold a team's wallet at its pre-sale value until `until`, then flip. */
export function useHeldBudget(hold: HoldBudget | null) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!hold) return;
    const ms = hold.until - Date.now();
    if (ms <= 0) return;
    const t = window.setTimeout(() => force(x => x + 1), ms + 10);
    return () => window.clearTimeout(t);
  }, [hold]);
  return (t: Team) => {
    const active = hold && hold.teamId === t.id && Date.now() < hold.until;
    return {
      left: walletLeft(t) + (active ? hold.price : 0),
      squad: Math.max(0, memberCount(t) - (active ? 1 : 0)),
    };
  };
}

export const BudgetCell: React.FC<{
  team: Team;
  left: number;
  squad: number;
  max: number;
  budget: number;
  active: boolean;
  tileFont: number;
}> = ({ team, left, squad, max, budget, active, tileFont }) => {
  const frac = budget > 0 ? Math.max(0, Math.min(1, left / budget)) : 0;
  return (
    <div
      className="relative min-w-0 h-full grid"
      style={{
        gridTemplateColumns: 'auto minmax(0,1fr)',
        gridTemplateRows: 'minmax(0,1fr) auto',
        columnGap: '0.9vw',
        rowGap: '0.9vh',
        padding: '1.2vh 1.1vw 1.1vh',
      }}
    >
      <Crest team={team} active={active} className="self-center" style={{ fontSize: 'clamp(28px, 5.4vh, 60px)' }} />
      <div className="min-w-0 flex flex-col justify-center" style={{ gap: '0.8vh' }}>
        <span className="sf-label truncate" style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}>
          {boardName(team.name)}
        </span>
        <div className="flex items-end justify-between min-w-0" style={{ gap: '0.5em' }}>
          <span style={{ fontSize: tileFont }}>
            <FlapRow text={pad4(left)} length={4} kind="digits" stagger={40} weight={6} label={`${left} tokens left`} />
          </span>
          <span className="sf-plain" style={{ color: 'var(--muted)', fontSize: 'clamp(12px, 2vh, 22px)' }}>
            {squad}/{max}
          </span>
        </div>
      </div>
      <div className="sf-bar col-span-2" aria-hidden="true">
        <i style={{ transform: `scaleX(${frac})` }} />
      </div>
    </div>
  );
};

/** Phone budgets: 3x2 grid of chips with purses, plain type (too small for tiles). */
export const BudgetChip: React.FC<{ team: Team; left: number; squad: number; max: number; active: boolean }> = ({ team, left, squad, max, active }) => (
  <div className="flex items-center min-w-0" style={{ gap: 8, padding: '6px 8px' }}>
    <Crest team={team} active={active} style={{ fontSize: 30 }} />
    <div className="flex flex-col min-w-0" style={{ gap: 3 }}>
      <span className="sf-plain" style={{ fontSize: 17, color: active ? 'var(--ink)' : INK_DIM }}>{left}</span>
      <span className="sf-plain" style={{ fontSize: 12, color: 'var(--muted)' }}>{squad}/{max}</span>
    </div>
  </div>
);

/** Phone layout: narrow portrait screens. */
export function useIsPhone() {
  const q = '(max-width: 720px) and (orientation: portrait), (max-width: 520px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}
