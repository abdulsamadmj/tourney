import React, { useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '../../../wrapped/contract';
import { WrappedLogo } from '../../../wrapped/parts';
import { Shield, fillOf, inkOn } from '../shared';
import { splitName, teamColours } from './format';

/** Team badge: the uploaded logo as it is (no plate), else the theme's split shield. */
export const Badge: React.FC<{
  team: WrappedTeam | null | undefined;
  size: number;
  className?: string;
  style?: React.CSSProperties;
  /** Max width of a logo as a multiple of `size` (WrappedLogo default 1.6). */
  wide?: number;
}> = ({ team, size, className = '', style, wide }) => {
  const [broken, setBroken] = useState(false);
  if (team?.logoUrl && !broken) {
    return <WrappedLogo src={team.logoUrl} size={size} wide={wide} className={`ddw-logo ${className}`} style={style} onError={() => setBroken(true)} />;
  }
  return (
    <span className={`ddw-shield ${className}`} style={{ width: size, height: size * 1.18, ...style }}>
      <Shield team={teamColours(team)} keyline />
    </span>
  );
};

/** Player headshot, top-anchored; initials on the team colour when there is no photo. */
export const Photo: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null | undefined; className?: string }> = ({ player, team, className = '' }) => {
  const [broken, setBroken] = useState(false);
  const fill = fillOf(teamColours(team));
  const { first, last } = splitName(player.name);
  const initials = `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase() || '?';
  return (
    <div className={`ddw-photo ${className}`} style={{ ['--t-fill' as string]: fill, ['--t-ink' as string]: inkOn(fill) }}>
      {player.photoUrl && !broken ? (
        <img src={player.photoUrl} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <span className="ddw-photo-initials ddw-display">{initials}</span>
      )}
    </div>
  );
};

/** Sheared plate with level content (the theme's atom, export-safe: 2D skew only). */
export const Plate: React.FC<{ tone: 'white' | 'volt' | 'hot' | 'navy' | 'team'; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({
  tone,
  className = '',
  style,
  children,
}) => (
  <span className={`ddw-plate ddw-plate--${tone} ${className}`} style={style}>
    <span className="ddw-in">{children}</span>
  </span>
);

/** "HERE WE GO!" white stamp, slammed in at an angle. */
export const HereWeGo: React.FC<{ className?: string; size?: number }> = ({ className = '', size = 96 }) => (
  <span className={`ddw-hwg ${className}`} style={{ fontSize: size }}>
    <Plate tone="white">
      <span className="ddw-display">Here we go!</span>
    </Plate>
  </span>
);

/** The breaking-news ticker: hot tag + text (scrolls in motion, static when still). */
export const Ticker: React.FC<{ text: string; still: boolean }> = ({ text, still }) => {
  const item = (
    <span className="ddw-ticker-item">
      {text}
      <i className="ddw-ticker-sep" />
    </span>
  );
  return (
    <div className="ddw-ticker" aria-hidden>
      <Plate tone="hot" className="ddw-ticker-tag">
        <span className="ddw-label">Breaking</span>
      </Plate>
      <div className="ddw-ticker-run">
        <div className="ddw-ticker-track" data-static={still ? '' : undefined}>
          {item}
          {item}
          {item}
        </div>
      </div>
    </div>
  );
};

/** Three sheared bars (volt, white, navy) bleeding off the top edge: the broadcast cut, frozen. */
export const Bars: React.FC = () => (
  <div className="ddw-bars" aria-hidden>
    <i />
    <i />
    <i />
  </div>
);
