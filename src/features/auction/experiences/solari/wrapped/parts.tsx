import React, { useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '../../../wrapped/contract';
import { WrappedLogo } from '../../../wrapped/parts';
import { SF_AMBER, SF_MUTED, fitTiles, initials, teamPaint } from './board';
import { BoardRow } from './flaps';

/** The story's content width (1080 - 2 x 72 safe inset). */
export const COL_W = 936;

/**
 * Player photo on slats: the picture cut into horizontal slats with black seams, like a board
 * panel. Animated, the slats turn over top to bottom (2D scaleY); still, they are simply there.
 * Falls back to the player's initials when there is no photo or it fails to load.
 */
export const SlatPhoto: React.FC<{
  player: WrappedPlayer;
  still: boolean;
  slats?: number;
  delay?: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({ player, still, slats = 8, delay = 0, className = '', style }) => {
  const [broken, setBroken] = useState(false);
  const src = player.photoUrl && !broken ? player.photoUrl : null;
  const n = Math.max(2, slats);
  return (
    <div className={`sfw-photo ${className}`} style={style} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div
          key={i}
          className="sfw-slat"
          data-anim={still ? undefined : ''}
          style={{ top: `${(i * 100) / n}%`, height: `${100 / n}%`, animationDelay: still ? undefined : `${delay + i * 55}ms` }}
        >
          <div className="sfw-slat-img" style={{ top: `${-i * 100}%`, height: `${n * 100}%` }}>
            {src ? (
              <img src={src} alt="" draggable={false} onError={() => setBroken(true)} />
            ) : (
              <span className="sfw-mono-fill" style={{ fontSize: 300 }}>
                {initials(player.name)}
              </span>
            )}
          </div>
        </div>
      ))}
      <div className="sfw-seams">
        {Array.from({ length: n - 1 }, (_, i) => (
          <i key={i} style={{ top: `calc(${((i + 1) * 100) / n}% - 1.5px)` }} />
        ))}
      </div>
    </div>
  );
};

/** Team badge: the uploaded logo as it is (no tile), else a monogram crest in team colours. */
export const Badge: React.FC<{
  team: WrappedTeam | null;
  size: number;
  className?: string;
  style?: React.CSSProperties;
  /** Max width of a logo as a multiple of `size`: 1 in board rows (tiles are fitted to a square crest), wider for hero badges. */
  wide?: number;
}> = ({ team, size, className = '', style, wide = size >= 120 ? 1.5 : 1 }) => {
  const [broken, setBroken] = useState(false);
  const paint = teamPaint(team);
  const logo = team?.logoUrl && !broken ? team.logoUrl : null;
  if (logo) {
    const { boxShadow: _edge, background: _bg, ...rest } = style ?? {};
    return <WrappedLogo src={logo} size={size} wide={wide} className={`sfw-logo ${className}`} style={rest} onError={() => setBroken(true)} />;
  }
  return (
    <span
      className={`sfw-crest ${className}`}
      style={{
        width: size,
        height: size,
        background: paint.fill,
        color: paint.ink,
        fontSize: size * 0.46,
        boxShadow: paint.edge ? `inset ${Math.max(3, size * 0.06)}px 0 0 ${paint.edge}` : undefined,
        ...style,
      }}
      aria-hidden="true"
    >
      <span style={{ paddingTop: '0.06em' }}>{team ? initials(team.name) : '--'}</span>
      {size >= 40 && <span className="sfw-crest-seam" />}
    </span>
  );
};

/** Header strip: DEPARTURES, the tournament, and the gate number (= slide n of count). */
export const BoardHead: React.FC<{ tournament: string; index: number; count: number; t: number }> = ({ tournament, index, count, t }) => (
  <>
    <div className="sfw-head">
      <div className="sfw-head-l">
        <span className="sfw-mono" style={{ fontSize: 26, color: SF_AMBER, display: 'inline-flex', alignItems: 'center', gap: 14 }}>
          <span className="sfw-sq" style={{ fontSize: 26 }} />
          Departures
        </span>
        <span className="sfw-silk" style={{ fontSize: 30, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 520 }}>{tournament}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="sfw-silk" style={{ fontSize: 28 }}>Gate</span>
        <BoardRow text={String(index + 1).padStart(2, '0')} size={48} t={t} steps={4} stagger={30} />
        <span className="sfw-silk" style={{ fontSize: 28 }}>/ {String(count).padStart(2, '0')}</span>
      </div>
    </div>
    <div className="sfw-dbl" style={{ marginTop: 18 }} />
  </>
);

/** The status column word (NOW BOARDING, FINAL CALL...) in amber flaps. */
export const Status: React.FC<{ text: string; t: number; delay?: number; max?: number; style?: React.CSSProperties }> = ({ text, t, delay = 0, max = 84, style }) => (
  <BoardRow text={text} size={fitTiles(COL_W, text.length, max)} t={t} delay={delay} ink={SF_AMBER} steps={5} stagger={35} style={style} />
);

/** Silk-screened label over a flap value. */
export const Label: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <span className="sfw-silk" style={{ fontSize: 30, color: SF_MUTED, ...style }}>
    {children}
  </span>
);
