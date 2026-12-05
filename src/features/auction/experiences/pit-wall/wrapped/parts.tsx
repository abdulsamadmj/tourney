import React, { useState } from 'react';
import type { WrappedPlayer, WrappedTeam } from '../../../wrapped/contract';
import { WrappedLogo } from '../../../wrapped/parts';
import { PW_BG, PW_INK, PW_MUTED, SECTOR, type Sector, fitMono, monogram, teamPaint } from './timing';

/** The story's content width (1080 - 2 x 72 safe inset). */
export const COL_W = 936;

/** A carbon cell whose fill rolls up into its own box (staggered by `i`); static when still. */
export const Cell: React.FC<{
  i?: number;
  still: boolean;
  className?: string;
  style?: React.CSSProperties;
  inStyle?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ i = 0, still, className = '', style, inStyle, children }) => (
  <div className={`pww-cell ${className}`} style={style}>
    <div className="pww-in" data-anim={still ? undefined : ''} style={{ '--i': i, ...inStyle } as React.CSSProperties}>
      {children}
    </div>
  </div>
);

/** Digit roll: each character rolls up into a fixed slot, right to left. */
export const Roll: React.FC<{ text: string; still: boolean; delay?: number; className?: string; style?: React.CSSProperties }> = ({ text, still, delay = 0, className = '', style }) => {
  const chars = Array.from(text);
  return (
    <span className={`pww-roll ${className}`} style={style} role="img" aria-label={text}>
      {chars.map((c, i) => (
        <span key={i} className="pww-roll-slot" aria-hidden="true">
          <span className="pww-roll-ch" data-anim={still ? undefined : ''} style={still ? undefined : { animationDelay: `${delay + (chars.length - 1 - i) * 35}ms` }}>
            {c === ' ' ? ' ' : c}
          </span>
        </span>
      ))}
    </span>
  );
};

/** Team chip: the uploaded badge as it is (no tile, ring or shadow), else the monogram on the team fill. */
export const Chip: React.FC<{
  team: WrappedTeam | null;
  size: number;
  style?: React.CSSProperties;
  /** Max width of a logo as a multiple of `size` (WrappedLogo default 1.6). */
  wide?: number;
}> = ({ team, size, style, wide }) => {
  const [broken, setBroken] = useState(false);
  const paint = teamPaint(team);
  const logo = team?.logoUrl && !broken ? team.logoUrl : null;
  if (logo) {
    const { boxShadow: _ring, background: _bg, ...rest } = style ?? {};
    return <WrappedLogo src={logo} size={size} wide={wide} className="pww-logo" style={rest} onError={() => setBroken(true)} />;
  }
  return (
    <span
      className="pww-chip"
      style={{ width: size, height: size, background: paint.fill, color: paint.ink, fontSize: size * 0.42, boxShadow: paint.tick !== paint.fill ? `inset 0 0 0 ${Math.max(2, size * 0.04)}px ${paint.tick}` : undefined, ...style }}
      aria-hidden="true"
    >
      {team ? monogram(team.name) : '–'}
    </span>
  );
};

/** Full-bleed player photo for a cell, with a shade at the foot; initials when there is none. */
export const Photo: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; still: boolean }> = ({ player, team, still }) => {
  const [broken, setBroken] = useState(false);
  const src = player.photoUrl && !broken ? player.photoUrl : null;
  const paint = teamPaint(team);
  return (
    <>
      <div className={`pww-photo ${still ? '' : 'pww-fade'}`} data-anim={still ? undefined : ''} style={still ? undefined : { animationDelay: '220ms' }}>
        {src ? <img src={src} alt="" draggable={false} onError={() => setBroken(true)} /> : <span className="pww-photo-mono">{monogram(player.name)}</span>}
      </div>
      <div className="pww-shade" />
      <span className="pww-tick" style={{ background: team ? paint.tick : 'var(--pww-line, #383D42)' }} />
    </>
  );
};

/** Position plate: white with carbon ink for the leader, carbon otherwise. */
export const Plate: React.FC<{ text: string; lead?: boolean; size: number; style?: React.CSSProperties }> = ({ text, lead, size, style }) => (
  <span
    className="pww-plate"
    style={{ minWidth: size, height: size, padding: '0 0.18em', fontSize: size * 0.5, background: lead ? PW_INK : '#26282C', color: lead ? PW_BG : PW_INK, ...style }}
  >
    {text}
  </span>
);

/** Header strip: AUCTION WRAPPED wordmark, the tournament, LAP n/count, then the red rule. */
export const Head: React.FC<{ tournament: string; index: number; count: number; still: boolean }> = ({ tournament, index, count, still }) => (
  <>
    <Cell i={0} still={still} className="pww-head" style={{ height: 92 }}>
      <span className="pww-wide" style={{ fontSize: 30, whiteSpace: 'nowrap' }}>
        Wrapped
      </span>
      <span className="pww-label" style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', color: PW_MUTED, fontSize: 22 }}>
        {tournament}
      </span>
      <span className="pww-mono" style={{ fontSize: 30, fontWeight: 700 }}>
        <span style={{ color: PW_MUTED, fontWeight: 500, fontSize: 22, letterSpacing: '0.12em', marginRight: 12 }}>LAP</span>
        {String(index + 1).padStart(2, '0')}
        <span style={{ color: PW_MUTED }}>/{String(count).padStart(2, '0')}</span>
      </span>
    </Cell>
    <div className="pww-rule" data-anim={still ? undefined : ''} />
  </>
);

/** Session title cell: sector-colour tick, the session name big and wide, the short line under it. */
export const Session: React.FC<{ title: string; sector: Sector; line: React.ReactNode; still: boolean; i?: number }> = ({ title, sector, line, still, i = 1 }) => {
  const size = title.length <= 12 ? 104 : title.length <= 15 ? 86 : 74;
  return (
    <Cell i={i} still={still} style={{ height: 'auto' }} inStyle={{ position: 'relative', padding: '34px 34px 34px 50px' }}>
      <span className="pww-tick" style={{ background: SECTOR[sector], width: 14 }} />
      <div className="pww-wide" style={{ fontSize: size }}>
        {title}
      </div>
      <p className="pww-line" style={{ marginTop: 20, color: PW_INK }}>
        {line}
      </p>
    </Cell>
  );
};

/** Hero timing cell: mono label, one big number in the sector colour, a sector bar at the foot. */
export const HeroCell: React.FC<{
  label: string;
  value: string;
  unit?: string;
  sector: Sector;
  still: boolean;
  i?: number;
  height?: number;
  delay?: number;
}> = ({ label, value, unit, sector, still, i = 4, height = 300, delay = 450 }) => {
  const unitEm = unit ? 0.4 + unit.length * 0.38 : 0;
  const size = fitMono(COL_W - 80, value.length, 196, 0.6, unitEm);
  return (
    <Cell i={i} still={still} style={{ height }} inStyle={{ padding: '34px 40px 0', display: 'flex', flexDirection: 'column' }}>
      <span className="pww-label" style={{ fontSize: 26 }}>{label}</span>
      <div style={{ flex: '1 1 auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-start', paddingBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: size * 0.16 }}>
        <Roll text={value} still={still} delay={delay} className="pww-mono" style={{ fontSize: size, color: SECTOR[sector] }} />
        {unit && (
          <span className="pww-mono" style={{ fontSize: Math.min(58, size * 0.32), color: PW_MUTED, fontWeight: 700, paddingBottom: size * 0.12 }}>
            {unit}
          </span>
        )}
        </div>
      </div>
      <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 14, background: SECTOR[sector] }} />
    </Cell>
  );
};

/** Chequered flag strip (inline SVG, export-safe). */
export const Chequer: React.FC<{ w: number; h: number; sq: number }> = ({ w, h, sq }) => {
  const cols = Math.ceil(w / sq);
  const rows = Math.ceil(h / sq);
  const cells: React.ReactNode[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if ((r + c) % 2 === 0) cells.push(<rect key={`${r}-${c}`} x={c * sq} y={r * sq} width={sq} height={sq} fill={PW_INK} />);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }} aria-hidden="true">
      <rect width={w} height={h} fill={PW_BG} />
      {cells}
    </svg>
  );
};
