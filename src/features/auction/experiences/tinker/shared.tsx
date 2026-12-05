import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Player, Team } from '@/types/database.types';
import { monogram, readableInk, stageSizeOf, teamFill } from '../../live';
import { BadgeImage, badgeAttrs, useTeamBadge } from '../../console/TeamBadge';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/* ==========================================================================
   TINKER v2 shared bits: timing, team colour, crest, photo, fit-to-width type.
   Spec: docs/design/TINKER_V2.md ("one sheet, three islands").
   ========================================================================== */

/** One motion frame (seed digit 9): every duration is a multiple of it. */
export const FRAME = 0.09;
export const f = (n: number) => n * FRAME;
export const EASE = [0.2, 0.9, 0.1, 1] as const;
/** Crest pop on the sold beat. */
export const EASE_OVER = [0.34, 1.56, 0.64, 1] as const;

export const TK_BG = '#FFFFFF';
export const TK_INK = '#000000';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Flat team fill on white (secondary when the primary would vanish on paper). */
export function fillOf(team: TeamLike | null | undefined): string {
  if (!team) return TK_INK;
  return teamFill(team, TK_BG) || team.primary_color || TK_INK;
}
export const inkOn = (hex: string) => readableInk(hex, TK_INK);

export const fmt = (n: number | null | undefined) => String(Math.max(0, Math.round(n ?? 0)));
export const pad2 = (n: number | null | undefined) => String(Math.max(0, Math.floor(n ?? 0))).padStart(2, '0');

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };
export const posShort = (p: string | null | undefined) => (p ? POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase() : '');

/** Two display lines: first name, then the rest. One word stays one line. */
export function nameLines(full: string | null | undefined): string[] {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return [parts[0] ?? ''];
  return [parts[0], parts.slice(1).join(' ')];
}
/** "Marcus Vance" -> "Vance" (sold list). */
export function surname(full: string | null | undefined): string {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join(' ') : parts[0] ?? '';
}

/** Calls onDone once after `ms`. */
export function useAutoDone(onDone: () => void, ms: number) {
  const cb = useRef(onDone);
  cb.current = onDone;
  useEffect(() => {
    const t = stageTimeout(() => cb.current(), ms);
    return () => stageClearTimeout(t);
  }, [ms]);
}

/** True once `key` (non-null) has stayed the same for `ms`. False on the render where it changes. */
export function useElapsed(ms: number, key: string | null): boolean {
  const [doneKey, setDoneKey] = useState<string | null>(null);
  useEffect(() => {
    if (key == null) return;
    const t = stageTimeout(() => setDoneKey(key), ms);
    return () => stageClearTimeout(t);
  }, [ms, key]);
  return key != null && doneKey === key;
}

/* ------------------------------------------------------------------ layout
   wide  : landscape screens (the spec's 7 / 31 / 9 / 20 / 3 / 23 / 7 sheet)
   tall  : portrait phones and tablets (one column)
   short : landscape phones (bid + player only)                            */
export type TkMode = 'wide' | 'tall' | 'short';

export function modeFor(w: number, h: number): TkMode {
  const z = stageSizeOf(w, h);
  if (z.orientation === 'portrait') return 'tall';
  return z.short ? 'short' : 'wide';
}

/* ---------------------------------------------------------------- fit text
   Shrinks a block's font so its widest line fits its own width: 100%, 82%, 68%,
   then continuous. Re-runs on resize and when webfonts land. */
export function useFitWidth<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.setProperty('--fit', '1');
      const avail = el.clientWidth;
      if (!avail) return;
      let widest = 0;
      el.querySelectorAll<HTMLElement>('[data-fit-line]').forEach(l => {
        widest = Math.max(widest, l.scrollWidth);
      });
      if (!widest) widest = el.scrollWidth;
      const need = avail / widest;
      const k = need >= 1 ? 1 : need >= 0.82 ? 0.82 : need >= 0.68 ? 0.68 : Math.max(0.3, need * 0.98);
      el.style.setProperty('--fit', String(k));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    document.fonts?.ready.then(fit).catch(() => {});
    document.fonts?.addEventListener?.('loadingdone', fit);
    return () => {
      ro.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', fit);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/* ------------------------------------------------------------------- crest
   A flat square in team primary, Anton monogram in readable ink, 1px ink border. With an uploaded
   club badge: the same square as a paper plate (dark plate for white artwork), the badge contained
   inside and the team colour kept as an inner keyline. */
export const Crest: React.FC<{
  team: TeamLike | null | undefined;
  className?: string;
  style?: React.CSSProperties;
}> = ({ team, className = '', style }) => {
  const badge = useTeamBadge(team);
  const fill = team ? fillOf(team) : 'transparent';
  if (team && badge.kind === 'logo') {
    return (
      <span className={`tk-crest ${className}`} style={{ ['--tk-team' as string]: fill, ...style }} aria-hidden="true" {...badgeAttrs(badge)}>
        <BadgeImage badge={badge} />
      </span>
    );
  }
  return (
    <span
      className={`tk-crest ${className}`}
      style={{ background: fill, color: team ? inkOn(fill) : 'var(--muted)', ...style }}
      aria-hidden="true"
    >
      {team ? monogram(team.name) : ''}
    </span>
  );
};

/** Full-colour photo (or initials on soft paper when there is none). */
export const PhotoImg: React.FC<{ player: Pick<Player, 'photo_url' | 'full_name'>; className?: string }> = ({
  player,
  className = '',
}) =>
  player.photo_url ? (
    <img className={`tk-img ${className}`} src={player.photo_url} alt="" draggable={false} />
  ) : (
    <span className={`tk-img tk-img-none ${className}`}>{monogram(player.full_name)}</span>
  );

/* ------------------------------------------------------------ DOM anchors
   Overlays line themselves up with the stage by measuring these. */
export const ANCHOR = {
  amount: 'data-tk-amount',
  leaderCrest: 'data-tk-leader-crest',
  leaderName: 'data-tk-leader-name',
  player: 'data-tk-player',
  photo: 'data-tk-photo',
  purse: 'data-tk-purse',
} as const;

export function rectOf(sel: string): DOMRect | null {
  const el = document.querySelector<HTMLElement>(`[data-screen="live-auction"] ${sel}`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : null;
}
export function elOf(sel: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-screen="live-auction"] ${sel}`);
}
