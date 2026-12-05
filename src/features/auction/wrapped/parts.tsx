/**
 * Small building blocks for Wrapped skins (shared skin and theme skins may use them): text that
 * shrinks to fit, team badges with the TeamCrest fallback, player photos with the PlayerPhoto
 * fallback, the tournament mark. All of them render the same on screen and in the PNG export.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { Player, Team } from '@/types/database.types';
import { PlayerPhoto } from '../console/PlayerPhoto';
import { TeamCrest } from '../console/TeamCrest';
import { monogram, teamFill } from '../live/teamIdentity';
import { useThemeInk } from '../console/useThemeInk';
import type { WrappedPlayer, WrappedStats, WrappedTeam } from './contract';

/** Stable colour for a team without colours (by name), so crests and bars never go blank. */
const FALLBACK = ['#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#ea580c', '#db2777'];
export function teamColor(team: WrappedTeam | null | undefined): string {
  if (!team) return '#64748b';
  if (team.primary) return team.primary;
  let h = 0;
  for (const ch of team.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}

/**
 * Team colour that stands out on the theme ground (the secondary colour when the primary is too
 * close to the background, as TeamCrest does). For stripes, bars and glows.
 */
export function useTeamFill(): (team: WrappedTeam | null | undefined) => string | null {
  const { bg } = useThemeInk();
  return team => (team ? teamFill(crestTeam(team), bg) : null);
}

/** WrappedTeam as the TeamCrest props. */
export function crestTeam(team: WrappedTeam): Pick<Team, 'name' | 'primary_color' | 'secondary_color'> {
  return { name: team.name, primary_color: teamColor(team), secondary_color: team.secondary ?? '#ffffff' };
}

/** WrappedPlayer as the PlayerPhoto props. */
export function photoPlayer(p: WrappedPlayer): Player {
  return { id: p.id, full_name: p.name, photo_url: p.photoUrl } as Player;
}

/**
 * A team (or tournament) logo as it is: no plate, ring, border or shadow box, natural aspect ratio
 * inside a `size`-high box (a wordmark may run up to `wide` times as wide), never cropped. Every
 * style is inline (so no skin's `img` rule can stretch it) and filter-free (the PNG export cannot
 * render filters). `onError` lets the caller switch to its fallback crest.
 */
export const WrappedLogo: React.FC<{
  src: string;
  size: number;
  /** Max width as a multiple of `size` (default 1.6, for wide wordmarks). */
  wide?: number;
  /** Centred in its slot (default) or start-aligned (rows). */
  align?: 'center' | 'start';
  onError?: () => void;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ src, size, wide = 1.6, align = 'center', onError, alt = '', className = '', style }) => (
  <span
    className={`wr-logo ${className}`}
    data-logo=""
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: align === 'start' ? 'flex-start' : 'center',
      flex: 'none',
      minWidth: size,
      height: size,
      background: 'none',
      border: 0,
      borderRadius: 0,
      boxShadow: 'none',
      padding: 0,
      overflow: 'visible',
      ...style,
    }}
  >
    <img
      src={src}
      alt={alt}
      draggable={false}
      referrerPolicy="no-referrer"
      onError={onError}
      style={{ display: 'block', width: 'auto', height: 'auto', maxWidth: Math.round(size * wide), maxHeight: size, objectFit: 'contain' }}
    />
  </span>
);

/** Team badge: the uploaded logo as it is, else (or when it fails) the app's TeamCrest monogram. */
export const TeamBadge: React.FC<{
  team: WrappedTeam;
  size: number;
  className?: string;
  style?: React.CSSProperties;
  align?: 'center' | 'start';
  /** Max width of a logo as a multiple of `size` (1 in fixed-width table columns). */
  wide?: number;
}> = ({ team, size, className = '', style, align, wide }) => {
  const [broken, setBroken] = useState(false);
  if (team.logoUrl && !broken) {
    return <WrappedLogo src={team.logoUrl} size={size} align={align} wide={wide} className={`wr-badge ${className}`} style={style} onError={() => setBroken(true)} />;
  }
  return <TeamCrest team={crestTeam(team)} size={size} className={className} />;
};

/** Player photo (top-anchored cover) with the initials fallback; fills its box. */
export const Photo: React.FC<{ player: WrappedPlayer; className?: string; style?: React.CSSProperties }> = ({ player, className = '', style }) => (
  <div className={className} style={style}>
    <PlayerPhoto player={photoPlayer(player)} className="h-full w-full" />
  </div>
);

/** Tournament logo as it is, else its monogram on the accent. */
export const TournamentMark: React.FC<{ tournament: WrappedStats['tournament']; size: number }> = ({ tournament, size }) => {
  const [broken, setBroken] = useState(false);
  if (tournament.logoUrl && !broken) {
    return <WrappedLogo src={tournament.logoUrl} size={size} className="wr-tmark" onError={() => setBroken(true)} />;
  }
  return (
    <span className="wr-tmark wr-tmark-mono" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {monogram(tournament.name)}
    </span>
  );
};

/**
 * Text that starts at `max` px and shrinks (down to `min`) until it fits its box width and at most
 * `lines` lines. Measured after layout and again once web fonts are ready, so the same size is
 * used on screen and in the export (which re-renders the slide offscreen at 1:1).
 */
export const FitText: React.FC<{
  children: React.ReactNode;
  max: number;
  min?: number;
  lines?: number;
  lineHeight?: number;
  className?: string;
  style?: React.CSSProperties;
  as?: 'div' | 'h1' | 'h2' | 'p';
}> = ({ children, max, min = 32, lines = 2, lineHeight = 0.92, className = '', style, as = 'div' }) => {
  const ref = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState(max);
  const text = typeof children === 'string' ? children : '';

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const fit = () => {
      if (cancelled || !el.isConnected) return;
      let fs = max;
      el.style.fontSize = `${fs}px`;
      for (let i = 0; i < 40 && fs > min; i++) {
        // glyphs of tall / condensed faces (Anton, Outfit) overflow a tight line box: allow ~a third
        // of an em, still far less than one extra line
        const tooTall = el.scrollHeight > Math.ceil(fs * (lineHeight * lines + 0.35)) + 2;
        const tooWide = el.scrollWidth > el.clientWidth + 1;
        if (!tooTall && !tooWide) break;
        fs = Math.max(min, Math.floor(fs * 0.94));
        el.style.fontSize = `${fs}px`;
      }
      setSize(fs);
    };
    fit();
    document.fonts?.ready.then(fit).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [max, min, lines, lineHeight, text]);

  const Tag = as as 'div';
  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      className={className}
      style={{ ...style, fontSize: size, lineHeight, overflowWrap: 'normal', wordBreak: 'normal' }}
    >
      {children}
    </Tag>
  );
};
