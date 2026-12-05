import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '@/features/auction/wrapped/contract';
import { Crest, fillOf, inkOn, splitName } from '../shared';

/** Club colours the saleroom hands out when a club has none set (stable per club id). */
const HOUSE = ['#B22450', '#1F5A3F', '#C98E2A', '#2E5E8C', '#6B3FA0', '#C2562B', '#2F7F6F', '#8C2F39'];

export function hashOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A Wrapped team in the shape the theme's Crest and colour helpers take. */
export function asTeam(t: WrappedTeam) {
  const primary = t.primary || HOUSE[hashOf(t.id || t.name) % HOUSE.length];
  return { name: t.name || 'Club', primary_color: primary, secondary_color: t.secondary || '' };
}

export const teamFill = (t: WrappedTeam | null | undefined) => (t ? fillOf(asTeam(t)) : '#1C2921');
export const teamInk = (t: WrappedTeam | null | undefined) => inkOn(teamFill(t));

/**
 * Font size (px) so `text` fits `width` in the condensed display face; `k` is the average glyph
 * width in em (Barlow Condensed 800 caps ~0.42; FitLine corrects the rest).
 */
export const fit = (text: string, width: number, max: number, k = 0.42) => Math.max(18, Math.min(max, Math.floor(width / (Math.max(1, text.length) * k))));

/** One line of display type: starts at the estimated size for `width`, then measured down to fit. */
export const Fit: React.FC<{ text: string; width: number; max: number; min?: number; className?: string }> = ({ text, width, max, min = 24, className }) => (
  <FitLine max={fit(text, width, max)} min={Math.min(min, fit(text, width, max))} className={className}>
    {text}
  </FitLine>
);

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

export const initials = (name: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase() || '?';

/** Player headshot, top-anchored; initials on the club colour when there is no photo. */
export const Photo: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; className?: string }> = ({ player, team, className = '' }) => {
  const [broken, setBroken] = useState(false);
  const bg = teamFill(team);
  return (
    <div className={`hmw-photo ${className}`} style={{ background: bg, color: inkOn(bg) }}>
      {player.photoUrl && !broken ? (
        <img src={player.photoUrl} alt={player.name} draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="hmw-photo-none">{initials(player.name)}</span>
      )}
    </div>
  );
};

/** The club's uploaded badge on an ivory roundel, or the theme's shield crest. */
export const Badge: React.FC<{ team: WrappedTeam; size: number; className?: string; style?: React.CSSProperties }> = ({ team, size, className = '', style }) => {
  const [broken, setBroken] = useState(false);
  if (team.logoUrl && !broken) {
    return (
      <span className={`hmw-badge hmw-badge-img ${className}`} style={{ width: size, height: size, ...style }}>
        <img src={team.logoUrl} alt={team.name} draggable={false} onError={() => setBroken(true)} />
      </span>
    );
  }
  return (
    <span className={`hmw-badge ${className}`} style={{ width: size, height: size * 1.19, ...style }}>
      <Crest team={asTeam(team)} keyline style={{ width: '100%', height: '100%', display: 'block' }} />
    </span>
  );
};

/** First name small, surname big (shrunk to fit one line of `width`). */
export const Name: React.FC<{ name: string; width: number; max: number }> = ({ name, width, max }) => {
  const { first, last } = splitName(name);
  const sur = (last || 'Player').toUpperCase();
  return (
    <div className="hmw-name">
      {first && <span className="hmw-name-first">{first}</span>}
      <Fit text={sur} width={width} max={max} className="hmw-name-last" />
    </div>
  );
};

/**
 * The gavel and sound block in profile (the theme's 2D gavel drawing, static). `raised` lifts it
 * off the block; otherwise it is caught on the strike.
 */
export const Gavel: React.FC<{ raised?: boolean; className?: string; style?: React.CSSProperties }> = ({ raised, className, style }) => (
  <svg viewBox="0 -40 200 160" className={className} style={style} aria-hidden="true">
    <ellipse cx="56" cy="112" rx="58" ry="6" fill="rgba(0,0,0,0.35)" />
    <rect x="14" y="98" width="84" height="12" rx="3" fill="#4A1F14" />
    <rect x="14" y="98" width="84" height="3" rx="1.5" fill="#6B3424" />
    <g transform={raised ? 'translate(0 -24) rotate(26 186 62)' : undefined}>
      <path d="M70 58.5 L176 59.5 Q186 59 190 57 L190 67 Q186 65 176 64.5 L70 65.5 Z" fill="#4A1F14" />
      <rect x="120" y="57.5" width="4" height="9" rx="2" fill="#6B3424" />
      <rect x="140" y="57.8" width="4" height="8.4" rx="2" fill="#6B3424" />
      <rect x="160" y="58" width="4" height="8" rx="2" fill="#6B3424" />
      <path d="M40 30 H72 L76 34 V94 L72 98 H40 L36 94 V34 Z" fill="#4A1F14" />
      <rect x="40" y="33" width="5" height="62" fill="#6B3424" />
      <rect x="36" y="42" width="40" height="4" fill="#E8AB3B" />
      <rect x="36" y="82" width="40" height="4" fill="#E8AB3B" />
    </g>
    {!raised && (
      <g stroke="#E8AB3B" strokeWidth="2.4" strokeLinecap="round">
        <path d="M24 92 L10 84" />
        <path d="M22 80 L12 66" />
        <path d="M90 92 L104 84" />
      </g>
    )}
  </svg>
);
