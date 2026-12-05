import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '@/features/auction/wrapped/contract';
import { Crest, fillOf, inkOn, splitName } from '../shared';

/** Studio dye lots for clubs with no colours set (stable per club id). */
const DYES = ['#142BF5', '#F20D42', '#13864D', '#E05906', '#7A2CF5', '#0D0E16', '#00A0B0', '#C8102E'];

export function hashOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A Wrapped team in the shape the theme's Crest, Shirt and colour helpers take. */
export function asTeam(t: WrappedTeam) {
  const primary = t.primary || DYES[hashOf(t.id || t.name) % DYES.length];
  return { name: t.name || 'Club', primary_color: primary, secondary_color: t.secondary || '' };
}

export const teamFill = (t: WrappedTeam | null | undefined) => (t ? fillOf(asTeam(t)) : '#0D0E16');
export const teamInk = (t: WrappedTeam | null | undefined) => (t ? inkOn(teamFill(t)) : '#FFFFFF');

/**
 * Font size (px) so `text` fits `width` in Bricolage Grotesque 800 at 75% width; `k` is the
 * average glyph width in em (caps ~0.46; FitLine corrects the rest).
 */
export const fit = (text: string, width: number, max: number, k = 0.46) => Math.max(18, Math.min(max, Math.floor(width / (Math.max(1, text.length) * k))));

export const initials = (name: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase() || '?';

export { splitName };

/**
 * One line of display type at `max` px, shrunk until it fits its box width (measured after layout
 * and again when web fonts are ready, so the screen and the 1:1 export agree). Width only: the
 * tight line-heights of the display faces make height checks unreliable.
 */
export const FitLine: React.FC<{ children: string; max: number; min?: number; className?: string; style?: React.CSSProperties }> = ({ children, max, min = 24, className, style }) => {
  const ref = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(max);
  useLayoutEffect(() => {
    const el = ref.current;
    const text = textRef.current;
    if (!el || !text) return;
    let live = true;
    const run = () => {
      if (!live || !el.isConnected) return;
      let fs = max;
      el.style.fontSize = `${fs}px`;
      for (let i = 0; i < 60 && fs > min && text.offsetWidth + 2 > el.clientWidth; i++) {
        fs = Math.max(min, Math.floor(fs * 0.95));
        el.style.fontSize = `${fs}px`;
      }
      setSize(fs);
    };
    run();
    // Re-measure when a web font arrives (fonts.ready can resolve before a lazily used face loads).
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.ready.then(run).catch(() => undefined);
    fonts?.addEventListener?.('loadingdone', run);
    return () => {
      live = false;
      fonts?.removeEventListener?.('loadingdone', run);
    };
  }, [children, max, min]);
  return (
    <div ref={ref} className={className} style={{ ...style, fontSize: size }}>
      <span ref={textRef}>{children}</span>
    </div>
  );
};


/** The model shot: hard-edged, top-anchored; initials on the club colour when there is no photo. */
export const Photo: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; className?: string; style?: React.CSSProperties }> = ({ player, team, className = '', style }) => {
  const [broken, setBroken] = useState(false);
  const fill = teamFill(team);
  const alt = team?.secondary && team.secondary.toLowerCase() !== fill.toLowerCase() ? team.secondary : '#0D0E16';
  return (
    <div className={`klw-photo ${className}`} style={{ background: alt, color: inkOn(alt), ...style }}>
      {player.photoUrl && !broken ? (
        <img src={player.photoUrl} alt={player.name} draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="klw-photo-none">{initials(player.name)}</span>
      )}
    </div>
  );
};

/** The club's uploaded badge on a white square, or the theme's square crest block. */
export const Badge: React.FC<{ team: WrappedTeam; size: number; className?: string }> = ({ team, size, className = '' }) => {
  const [broken, setBroken] = useState(false);
  if (team.logoUrl && !broken) {
    return (
      <span className={`klw-badge klw-badge-img ${className}`} style={{ width: size, height: size }}>
        <img src={team.logoUrl} alt={team.name} draggable={false} onError={() => setBroken(true)} />
      </span>
    );
  }
  return <Crest team={asTeam(team)} size={`${size}px`} className={`klw-badge ${className}`} />;
};

/** A photographer's flashbulb: a hard four-point glint in a soft white bloom (SVG, export-safe). */
export const Flash: React.FC<{ x: number; y: number; size: number; className?: string; style?: React.CSSProperties }> = ({ x, y, size, className = '', style }) => (
  <svg
    className={`klw-flashbulb ${className}`}
    viewBox="-50 -50 100 100"
    style={{ left: x - size / 2, top: y - size / 2, width: size, height: size, ...style }}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="klwBloom">
        <stop offset="0" stopColor="#fff" stopOpacity="1" />
        <stop offset="0.16" stopColor="#fff" stopOpacity="0.85" />
        <stop offset="0.42" stopColor="#DCE8FF" stopOpacity="0.32" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle r="50" fill="url(#klwBloom)" />
    <path d="M0 -46 L4 -4 L46 0 L4 4 L0 46 L-4 4 L-46 0 L-4 -4 Z" fill="#fff" />
    <path d="M0 -20 L2 -2 L20 0 L2 2 L0 20 L-2 2 L-20 0 L-2 -2 Z" fill="#fff" transform="rotate(45)" />
  </svg>
);
