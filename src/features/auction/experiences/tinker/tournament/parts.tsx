import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useBadgePreload } from '@/features/auction/live/teamBadge';
import { asTeam, boardAttrs } from '@/features/tournament/live/visuals/shared';
import type { TeamLike, TeamsById } from '@/features/tournament/live/visuals/shared';
import { Crest, EASE } from '../shared';
import './tournament.css';

/* ==========================================================================
   Tinker tournament bits: the sheet (graph paper board), the crest at a size, the highlighter.
   Logos bare (the tinker Crest: a logo alone, else the flat monogram square). White artwork on
   the white sheet gets an ink hairline and a hard ink drop-shadow of its own shape (tournament.css,
   [data-tone='light']), never a plate.
   ========================================================================== */

/** The tinker crest at an edge length (any CSS length). */
export const TCrest: React.FC<{ team: TeamLike | null | undefined; size: string; className?: string }> = ({ team, size, className = '' }) => (
  <Crest team={team ? asTeam(team) : null} className={`tkt-crest ${className}`} style={{ '--crest': size } as React.CSSProperties} />
);

/** Warm every team's badge (and read its tone: white artwork gets its outline on the sheet). */
export function useTeamsBadgePreload(teamsById: TeamsById) {
  useBadgePreload(Object.values(teamsById));
}

/** The yellow highlighter behind the lower part of the type (drawn on when `on` turns true). */
export const Hl: React.FC<{ children: React.ReactNode; on?: boolean; lime?: boolean; delay?: number; instant?: boolean }> = ({
  children,
  on = true,
  lime,
  delay = 0,
  instant,
}) => (
  <span className="tkr-hl">
    <motion.i
      className={`tkr-swipe${lime ? ' tkr-swipe-lime' : ''}`}
      initial={instant ? false : { scaleX: 0 }}
      animate={{ scaleX: on ? 1 : 0 }}
      transition={instant ? { duration: 0 } : { duration: 0.27, delay, ease: EASE }}
    />
    {children}
  </span>
);

/**
 * The sheet every tinker board sits on: white graph paper, the TinkerSpace word top left, a mono
 * meta line top right. Fills its parent (`data-tournament-board`: the draw's hit shakes it).
 */
export const Sheet: React.FC<{
  variant: StageBoardProps['variant'];
  kind: string;
  what: string;
  meta?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  reduced?: boolean;
  children: React.ReactNode;
}> = ({ variant, kind, what, meta, className = '', style, reduced, children }) => (
  <motion.div
    className={`tkr tkt-board ${className}`}
    {...boardAttrs(variant, kind)}
    style={style}
    data-reduced={reduced ? '' : undefined}
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    transition={{ duration: 0.27 }}
  >
    <div className="tkr-grid" aria-hidden />
    <header className="tkt-head">
      <span className="tkr-word">
        TinkerSpace <span>{what}</span>
      </span>
      {meta && <span className="tkr-mono tkt-meta">{meta}</span>}
    </header>
    {children}
  </motion.div>
);

/** Two-digit position ("01"). */
export const two = (n: number) => String(n).padStart(2, '0');
