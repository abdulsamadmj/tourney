import React, { useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '../../../wrapped/contract';
import { monogram } from '../../../live';
import { WrappedLogo } from '../../../wrapped/parts';
import { printColours } from './format';

/**
 * Round crest sticker (the theme's Crest, at poster size): flat riso team fill, ink outline,
 * white die-cut edge, an ink drop shadow. An uploaded badge is shown as it is instead (no sticker).
 */
export const Crest: React.FC<{
  team: WrappedTeam | null | undefined;
  size: number;
  className?: string;
  style?: React.CSSProperties;
  /** Max width of a logo as a multiple of `size` (WrappedLogo default 1.6). */
  wide?: number;
}> = ({ team, size, className = '', style, wide }) => {
  const [broken, setBroken] = useState(false);
  const { fill, ink } = printColours(team);
  const mono = team ? monogram(team.name) : '—';
  if (team?.logoUrl && !broken) {
    return <WrappedLogo src={team.logoUrl} size={size} wide={wide} className={`mpw-logo ${className}`} style={style} onError={() => setBroken(true)} />;
  }
  return (
    <span className={`mpw-crest ${className}`} style={{ width: size, height: size, fontSize: size, background: fill, color: ink, ...style }} aria-hidden>
      <span className="mpw-crest-mono" style={{ fontSize: mono.length > 1 ? '0.36em' : '0.46em' }}>
        {mono}
      </span>
    </span>
  );
};

/**
 * Halftone press photo, export-safe: the photo, a petrol duotone wash and a cream dot screen laid
 * over it (plain gradients; no canvas, filter or blend mode). No photo: initials screened in petrol.
 */
export const PressPhoto: React.FC<{ player: WrappedPlayer; className?: string }> = ({ player, className = '' }) => {
  const [broken, setBroken] = useState(false);
  const initials =
    player.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(w => w[0])
      .join('')
      .toUpperCase() || '?';
  const has = player.photoUrl && !broken;
  return (
    <div className={`mpw-photo ${has ? '' : 'mpw-photo--none'} ${className}`}>
      {has ? (
        <>
          <img src={player.photoUrl!} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          <i className="mpw-photo-wash" />
          <i className="mpw-photo-screen" />
        </>
      ) : (
        <span className="mpw-photo-initials">{initials}</span>
      )}
    </div>
  );
};

/** Rubber stamp: vermilion ink in a double ruled box, struck at an angle. */
export const Stamp: React.FC<{ text: string; size?: number; angle?: number; className?: string; style?: React.CSSProperties }> = ({
  text,
  size = 64,
  angle = -8,
  className = '',
  style,
}) => (
  <span className={`mpw-stamp ${className}`} style={{ fontSize: size, ['--a' as string]: `${angle}deg`, ...style }}>
    <span>{text}</span>
  </span>
);
