/**
 * Pieces shared by LineupPitch (read-only) and LineupEditor: the pitch markings, a player's face
 * (bare photo, else a monogram in the team colour), short names, team paint and the measured box.
 */
import React, { useLayoutEffect, useState } from 'react';
import { readableInk } from '@/features/auction/live/teamIdentity';
import './lineup.css';
import type { PlayerMatchStats } from './stats';

export interface PitchPlayer {
  id: string;
  name: string;
  nickname?: string | null;
  photo_url?: string | null;
  jersey_number?: number | null;
}

/** Name on a token: the nickname, else the last word of 3+ letters, else the first word. */
export function shortName(p: Pick<PitchPlayer, 'name' | 'nickname'> | null | undefined): string {
  if (!p) return '?';
  if (p.nickname?.trim()) return p.nickname.trim();
  const words = (p.name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  for (let i = words.length - 1; i > 0; i--) if (words[i].replace(/[^\p{L}]/gu, '').length >= 3) return words[i];
  return words[0];
}

export function initials(name: string | null | undefined): string {
  return (name ?? '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase() || '?';
}

/** CSS variables for a team colour (fill + readable ink). */
export function teamPaint(color: string | null | undefined): React.CSSProperties {
  const fill = color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#3a3a3a';
  return { '--lu-team': fill, '--lu-team-ink': readableInk(fill) } as React.CSSProperties;
}

/** Face size (px) for a pitch `width` px wide holding `n` starters. */
export function tokenSize(width: number, n: number, variant: 'stage' | 'phone' | 'page' = 'page'): number {
  const k = n <= 5 ? 0.17 : n <= 7 ? 0.155 : n <= 9 ? 0.135 : 0.118;
  const max = variant === 'stage' ? 120 : 84;
  return Math.round(Math.max(24, Math.min(max, (width || 320) * k)));
}

/** Size of an element, kept up to date (ResizeObserver). */
export function useBoxSize<T extends HTMLElement>(ref: React.RefObject<T | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setSize(s => (Math.abs(s.width - r.width) < 0.5 && Math.abs(s.height - r.height) < 0.5 ? s : { width: r.width, height: r.height }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Pitch lines (a 68 x 105 pitch, drawn to the box; the box keeps that aspect ratio). */
/**
 * The pitch lines. `area` 'half' (default): a team's own half, from the halfway line (top, with the
 * centre circle's half) to its goal; 'full': the whole pitch (both lineups, MatchPitch).
 */
export const PitchMarkings: React.FC<{ area?: 'half' | 'full' }> = React.memo(({ area = 'half' }) => (
  <svg className="lu-marks" viewBox={area === 'full' ? '0 0 68 105' : '0 50 68 55'} preserveAspectRatio="none" aria-hidden focusable="false">
    <g fill="none" stroke="var(--lu-chalk)" strokeWidth="1.6">
      <rect x="2.5" y="2.5" width="63" height="100" rx="0.6" />
      <line x1="2.5" y1="52.5" x2="65.5" y2="52.5" />
      <circle cx="34" cy="52.5" r="9.15" />
      <rect x="13.84" y="2.5" width="40.32" height="16.5" />
      <rect x="24.84" y="2.5" width="18.32" height="5.5" />
      <rect x="13.84" y="86" width="40.32" height="16.5" />
      <rect x="24.84" y="97" width="18.32" height="5.5" />
      <path d="M 26.69 19 A 9.15 9.15 0 0 0 41.31 19" />
      <path d="M 26.69 86 A 9.15 9.15 0 0 1 41.31 86" />
      <path d="M 2.5 4 A 1.5 1.5 0 0 0 4 2.5 M 64 2.5 A 1.5 1.5 0 0 0 65.5 4 M 65.5 101 A 1.5 1.5 0 0 0 64 102.5 M 4 102.5 A 1.5 1.5 0 0 0 2.5 101" />
    </g>
    <g fill="var(--lu-chalk)">
      <circle cx="34" cy="52.5" r="0.6" />
      <circle cx="34" cy="13.5" r="0.5" />
      <circle cx="34" cy="91.5" r="0.5" />
    </g>
    <g fill="rgb(255 255 255 / 0.18)" stroke="var(--lu-chalk)" strokeWidth="1.2">
      <rect x="30.34" y="0.6" width="7.32" height="1.9" />
      <rect x="30.34" y="102.5" width="7.32" height="1.9" />
    </g>
  </svg>
));
PitchMarkings.displayName = 'PitchMarkings';

/** Goals (a ball, with the count past one), own goals, assists and cards, round a face. */
export const StatBadges: React.FC<{ stats: PlayerMatchStats }> = ({ stats: s }) => {
  if (!s.goals && !s.ownGoals && !s.assists && !s.yellow && !s.red) return null;
  const label = [s.goals && `${s.goals} goal${s.goals > 1 ? 's' : ''}`, s.ownGoals && 'own goal', s.assists && `${s.assists} assist${s.assists > 1 ? 's' : ''}`, s.red ? 'sent off' : s.yellow && 'booked']
    .filter(Boolean)
    .join(', ');
  return (
    <span className="lu-stats" aria-label={label} title={label}>
      {s.goals > 0 && (
        <span className="lu-stat lu-stat-goal">
          ⚽{s.goals > 1 && <b>{s.goals}</b>}
        </span>
      )}
      {s.ownGoals > 0 && <span className="lu-stat lu-stat-og">OG</span>}
      {s.assists > 0 && (
        <span className="lu-stat lu-stat-assist">
          A{s.assists > 1 && <b>{s.assists}</b>}
        </span>
      )}
      {s.red > 0 ? <i className="lu-stat-card" data-c="red" /> : s.yellow > 0 ? <i className="lu-stat-card" data-c="yellow" /> : null}
    </span>
  );
};

/** A player's face: the photo bare in a circle, else the monogram (shirt number or initials). */
export const PlayerFace: React.FC<{
  player: PitchPlayer | null | undefined;
  captain?: boolean;
  /** Goals, assists and cards in this match (badges round the face). */
  stats?: PlayerMatchStats | null;
  className?: string;
  children?: React.ReactNode;
}> = ({ player, captain, stats, className = '', children }) => {
  const [broken, setBroken] = useState<string | null>(null);
  const photo = player?.photo_url && broken !== player.photo_url ? player.photo_url : null;
  return (
    <span className={`lu-face ${className}`}>
      <span className="lu-face-clip">
        {photo ? (
          <img src={photo} alt="" draggable={false} loading="lazy" onError={() => setBroken(photo)} />
        ) : (
          <span className="lu-mono">{player?.jersey_number != null ? player.jersey_number : initials(player?.name)}</span>
        )}
      </span>
      {captain && (
        <span className="lu-cap" aria-label="Captain" title="Captain">
          C
        </span>
      )}
      {stats && <StatBadges stats={stats} />}
      {children}
    </span>
  );
};
