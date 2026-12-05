import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Team } from '@/types/database.types';
import { monogram, relativeLuminance, teamFill } from '../../live';
import { BadgeImage, badgeAttrs, useTeamBadge } from '../../console/TeamBadge';
import { stageClearTimeout, stageNow, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   Pit Wall: shared atoms and helpers (DIRECTIONS_V2.md section 4).
   ========================================================================== */

/** Theme ground and dark ink (token values, only used for luminance maths on team colours). */
export const PW_BG = '#111213';
export const PW_DARK = '#111213';

/** --ease-snap: cubic-bezier(.3,0,.1,1). No overshoot anywhere in this direction. */
export const SNAP = [0.3, 0, 0.1, 1] as const;
export const EASE_IN = [0.55, 0, 0.8, 0.25] as const;

/** Seed timings (ms → s). */
export const T = {
  shuffle: 0.14, // row shuffle
  digit: 0.09, // one digit step
  digitStagger: 0.03,
  tallHold: 0.76, // tall row eases to normal at 760ms
  settle: 0.2,
} as const;

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on carbon (secondary when the primary would vanish on the ground). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return 'var(--surface-2)';
  return teamFill(team, PW_BG) || team.primary_color || 'var(--surface-2)';
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Ink on a team fill: whichever of carbon and white contrasts more. Stricter than readableInk's
 * 0.42 cut-off, which leaves white on cyan / orange at about 2.4:1 on a projector.
 */
export function inkOn(hex: string | null | undefined): string {
  if (!hex || hex.startsWith('var(')) return 'var(--ink)';
  const l = relativeLuminance(hex);
  return contrast(l, relativeLuminance(PW_DARK)) >= contrast(l, 1) ? PW_DARK : '#FFFFFF';
}

export function teamInk(team: TeamLike | null | undefined): string {
  return team ? inkOn(fillOf(team)) : 'var(--ink)';
}

/** "Marcus Vance" → first "Marcus", last "Vance"; single words go to `last`. */
export function splitName(full: string | null | undefined): { first: string; last: string } {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/** Shrink steps by character count (spec 0.4): 100%, 82% (> 10), 68% (> 14). Never truncate. */
export function nameK(s: string, a = 10, b = 14): number {
  const n = s.length;
  if (n > b) return 0.68;
  if (n > a) return 0.82;
  return 1;
}

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

export const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
/** Plain integers up to 9999, grouped above. */
export const fmt = (n: number | null | undefined) => {
  const v = Math.round(n ?? 0);
  return Math.abs(v) < 10000 ? String(v) : v.toLocaleString('en-US');
};

/** Keep a short last word ("FC", "SC") on the line before it. */
export const glue = (name: string) => name.replace(/ (\S{1,3})$/, '\u00a0$1');

/** "Lucas Silva" → "L. Silva". */
export const shortName = (full: string | null | undefined) => {
  const { first, last } = splitName(full);
  return first ? `${first.charAt(0)}. ${last}` : last;
};

/** Calls onDone after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  useEffect(() => {
    const t = stageTimeout(onDone, ms);
    return () => stageClearTimeout(t);
  }, [onDone, ms]);
}

/** True while stageNow() < until; re-renders when it flips. */
export function useUntil(until: number | null): boolean {
  const [, bump] = useState(0);
  const active = until != null && stageNow() < until;
  useEffect(() => {
    if (until == null) return;
    const ms = until - stageNow();
    if (ms <= 0) return;
    const t = stageTimeout(() => bump(x => x + 1), ms + 16);
    return () => stageClearTimeout(t);
  }, [until]);
  return active;
}

/** Flips to true `ms` after `key` changes (false while key is null). */
export function useElapsed(ms: number, key: string | null): boolean {
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (key == null) return;
    const t = stageTimeout(() => setDone(key), ms);
    return () => stageClearTimeout(t);
  }, [ms, key]);
  return key != null && done === key;
}

/* --------------------------------------------------------------------------
   Stage box: size + layout class (wide / mid / tall, short, tight)
   -------------------------------------------------------------------------- */

export type PwLayout = 'wide' | 'mid' | 'tall';
export interface PwBox {
  w: number;
  h: number;
  layout: PwLayout;
  /** Landscape with little height (phone on its side): no purses, fewer rows. */
  short: boolean;
  /** Small phone: header keeps only wordmark + live state. */
  tight: boolean;
}

export function classify(w: number, h: number): PwBox {
  const ar = w / Math.max(1, h);
  const layout: PwLayout = ar < 0.9 ? 'tall' : ar < 1.68 ? 'mid' : 'wide';
  return { w, h, layout, short: layout !== 'tall' && h < 560, tight: layout === 'tall' && (h < 700 || w < 380) };
}

/* --------------------------------------------------------------------------
   Atoms
   -------------------------------------------------------------------------- */

/**
 * Rounded-square crest chip (2px radius), team primary, monogram in Saira 800. With a club badge:
 * the same chip as a plate (light for dark artwork, carbon for white artwork) holding the badge,
 * ringed in the team colour (`currentColor`, so the tall-row ring rule follows it).
 */
export const Chip: React.FC<{ team: TeamLike | null | undefined; className?: string; style?: React.CSSProperties }> = ({
  team,
  className = '',
  style,
}) => {
  const badge = useTeamBadge(team);
  const bg = fillOf(team);
  const edge = team && bg !== team.primary_color ? team.primary_color : undefined;
  if (team && badge.kind === 'logo') {
    // The caller's ring (for a chip on a team-colour flood) gives way to the team-colour ring:
    // the plate itself already stands off any flood.
    const { boxShadow: _ring, background: _bg, ...rest } = style ?? {};
    return (
      <span className={`pw-chip pw-chip--badge ${className}`} style={{ ...rest, color: bg }} aria-hidden="true" {...badgeAttrs(badge)}>
        <BadgeImage badge={badge} />
      </span>
    );
  }
  return (
    <span
      className={`pw-chip ${className}`}
      style={{ background: bg, color: inkOn(bg), boxShadow: edge ? `inset 0 0 0 2px ${edge}` : undefined, ...style }}
      aria-hidden="true"
    >
      {team ? monogram(team.name) : '–'}
    </span>
  );
};

/** 6px full-height team-primary bar at a row's left edge. */
export const Tick: React.FC<{ team: TeamLike | null | undefined; className?: string }> = ({ team, className = '' }) => (
  <span className={`pw-tick ${className}`} style={{ background: team ? team.primary_color || fillOf(team) : 'var(--line)' }} aria-hidden="true" />
);

/**
 * Digit roll: only the characters that changed roll upward one step (old up and out, new up and
 * in), 90ms each, 30ms stagger right to left. Old to new directly, never through intermediate
 * values. Each character sits in a fixed-width slot so the numerals never jitter.
 */
export const Roll: React.FC<{
  text: string;
  reduced: boolean;
  className?: string;
  /** Delay before the first (rightmost) digit rolls, seconds. */
  delay?: number;
  /** Slot width per digit (em). */
  slot?: number;
}> = ({ text, reduced, className = '', delay = 0, slot }) => {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const chars = text.split('');
  const n = chars.length;
  return (
    <span className={`pw-roll ${className}`} aria-label={text} role="text">
      {chars.map((c, i) => {
        const fromRight = n - 1 - i;
        const narrow = c === ':' || c === ',' || c === '.';
        return (
          <span
            key={`p${fromRight}`}
            className="pw-roll-slot"
            data-narrow={narrow ? '' : undefined}
            style={slot && !narrow ? { width: `${slot}em` } : undefined}
            aria-hidden="true"
          >
            <AnimatePresence initial={mounted.current && !reduced}>
              <motion.span
                key={c}
                className="pw-roll-ch"
                initial={reduced ? { opacity: 0 } : { y: '100%' }}
                animate={{
                  y: '0%',
                  opacity: 1,
                  transition: reduced ? { duration: 0.15 } : { duration: T.digit, ease: SNAP, delay: delay + fromRight * T.digitStagger },
                }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0.15 } }
                    : { y: '-100%', transition: { duration: T.digit, ease: SNAP, delay: delay + fromRight * T.digitStagger } }
                }
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
};

/**
 * Vertical roll swap for a whole block (leader cell, names): old up and out, new up and in.
 * `k` identifies the content.
 */
export const RollSwap: React.FC<{
  k: string;
  reduced: boolean;
  delay?: number;
  dur?: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ k, reduced, delay = 0, dur = 0.14, className = '', style, children }) => (
  <div className={`pw-swap ${className}`} style={style}>
    <AnimatePresence initial={false}>
      <motion.div
        key={k}
        className="pw-swap-in"
        initial={reduced ? { opacity: 0 } : { y: '100%' }}
        animate={{ y: '0%', opacity: 1, transition: reduced ? { duration: 0.15 } : { delay, duration: dur, ease: SNAP } }}
        exit={reduced ? { opacity: 0, transition: { duration: 0.15 } } : { y: '-100%', transition: { delay, duration: dur, ease: SNAP } }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  </div>
);
