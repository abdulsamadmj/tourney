import React, { useState } from 'react';
import { monogram, readableInk, relativeLuminance, teamFill } from '@/features/auction/live/teamIdentity';
import { teamColor } from '@/features/auction/wrapped/parts';
import { fmtTkn, type WrappedPlayer, type WrappedTeam } from '@/features/auction/wrapped/contract';

/* ==========================================================================
   Home Colours Wrapped bits: team paint on graphite, the roundel, the stand's card display
   (a mosaic of cards spelling the stat), the scarf, bunting and the full-bleed photo.
   ========================================================================== */

export const HC_BG = '#181716';
export const HC_S2 = '#32312F';

/** Flat team fill on graphite (secondary when the primary sits too close to the ground). */
export function fillOf(team: WrappedTeam | null | undefined): string {
  if (!team) return HC_S2;
  const primary = teamColor(team);
  return teamFill({ primary_color: primary, secondary_color: team.secondary ?? '' }, HC_BG) || primary;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Ink on a team fill: white only when it reaches 3.7:1 (all text on fills is large and heavy), else graphite. */
export function inkOn(hex: string): string {
  const l = relativeLuminance(hex);
  const white = contrast(1, l);
  const dark = contrast(relativeLuminance(HC_BG), l);
  const base = readableInk(hex, HC_BG);
  if (base === '#FFFFFF' && white < 3.7 && dark > white) return HC_BG;
  if (base === HC_BG && white >= 3.7 && white >= dark * 0.78) return '#FFFFFF';
  return base;
}

/** The team's scarf paint: fill, second colour (white when it would match), ink. */
export function paint(team: WrappedTeam | null | undefined): {
  fill: string;
  second: string;
  ink: string;
  style: React.CSSProperties;
} {
  const fill = fillOf(team);
  const raw = team?.secondary && team.secondary.toLowerCase() !== fill.toLowerCase() ? team.secondary : team ? teamColor(team) : '#FFFFFF';
  const second = raw.toLowerCase() === fill.toLowerCase() ? '#FFFFFF' : raw;
  const ink = inkOn(fill);
  return {
    fill,
    second,
    ink,
    style: {
      '--team': fill,
      '--team-2': second,
      '--team-ink': ink,
    } as React.CSSProperties,
  };
}

/** "1,250" (the number part of fmtTkn, same grouping). */
export const num = (n: number) => fmtTkn(n).replace(/\s*TKN$/, '');

export function splitName(full: string | null | undefined): {
  first: string;
  last: string;
} {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: '', last: parts[0] ?? '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

export const d = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as React.CSSProperties;

/* --------------------------------------------------------------- crests */

/** Roundel: team disc, second-colour inner ring, monogram in 900. `ring` adds a white outer ring. */
export const Roundel: React.FC<{
  team: WrappedTeam | null | undefined;
  size: number;
  ring?: boolean;
}> = ({ team, size, ring }) => {
  const p = paint(team);
  const mono = team ? monogram(team.name) : '–';
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="hcw-roundel" aria-hidden>
      {ring && <circle cx="50" cy="50" r="50" fill="#FFFFFF" />}
      <circle cx="50" cy="50" r={ring ? 45 : 50} fill={p.fill} />
      <circle cx="50" cy="50" r={ring ? 40 : 44.5} fill="none" stroke={p.second} strokeWidth="3.4" />
      <text
        x="50"
        y="50"
        dy="0.35em"
        textAnchor="middle"
        fill={team ? p.ink : '#A3A099'}
        fontFamily="Outfit, ui-sans-serif, system-ui, sans-serif"
        fontWeight={900}
        fontSize={mono.length > 2 ? 30 : 38}
      >
        {mono}
      </text>
    </svg>
  );
};

/** Club badge: the uploaded logo on a white disc, else the roundel. */
export const Badge: React.FC<{
  team: WrappedTeam | null | undefined;
  size: number;
  ring?: boolean;
}> = ({ team, size, ring }) => {
  const [broken, setBroken] = useState(false);
  if (team?.logoUrl && !broken) {
    return (
      <span className="hcw-badge" style={{ width: size, height: size }} aria-hidden>
        <img src={team.logoUrl} alt="" draggable={false} onError={() => setBroken(true)} />
      </span>
    );
  }
  return <Roundel team={team} size={size} ring={ring} />;
};

/** Tournament mark: its logo on a white disc, else a white roundel with its monogram. */
export const TournamentBadge: React.FC<{
  name: string;
  logoUrl: string | null;
  size: number;
}> = ({ name, logoUrl, size }) => {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken) {
    return (
      <span className="hcw-badge" style={{ width: size, height: size }} aria-hidden>
        <img src={logoUrl} alt="" draggable={false} onError={() => setBroken(true)} />
      </span>
    );
  }
  const mono = monogram(name);
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className="hcw-roundel" aria-hidden>
      <circle cx="50" cy="50" r="50" fill="#FFFFFF" />
      <circle cx="50" cy="50" r="43" fill="none" stroke={HC_BG} strokeWidth="2.6" />
      <text x="50" y="50" dy="0.35em" textAnchor="middle" fill={HC_BG} fontFamily="Outfit, ui-sans-serif, system-ui, sans-serif" fontWeight={900} fontSize={36}>
        {mono}
      </text>
    </svg>
  );
};

/* --------------------------------------------------------------- photo */

export const Photo: React.FC<{ player: WrappedPlayer; height: number }> = ({ player, height }) => {
  const [broken, setBroken] = useState(false);
  return (
    <div className="hcw-photo hcw-a-cut" style={{ height, ...d(0) }}>
      {player.photoUrl && !broken ? (
        <img src={player.photoUrl} alt="" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="hcw-photo-none" style={{ fontSize: Math.round(height * 0.42) }}>
          {monogram(player.name)}
        </span>
      )}
      <span className="hcw-grade" />
    </div>
  );
};

/* --------------------------------------------------------------- the stand */

/** 5x7 card-display glyphs (1 = card raised in colour). Unknown characters are skipped. */
const GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ':': ['0', '0', '1', '0', '1', '0', '0'],
  ',': ['0', '0', '0', '0', '0', '1', '1'],
  '.': ['0', '0', '0', '0', '0', '0', '1'],
  s: ['00000', '00000', '01111', '10000', '01110', '00001', '11110'],
  m: ['00000', '00000', '11010', '10101', '10101', '10101', '10101'],
  h: ['10000', '10000', '10110', '11001', '10001', '10001', '10001'],
  ' ': ['00', '00', '00', '00', '00', '00', '00'],
};

/** The bitmap for `text`: 7 rows, glyphs separated by one empty column; `glyphOf[col]` is the glyph index (-1 in gaps). */
export function standBitmap(text: string): {
  rows: boolean[][];
  glyphOf: number[];
} {
  const glyphs = text
    .split('')
    .map(c => GLYPHS[c])
    .filter(Boolean) as string[][];
  const rows: boolean[][] = Array.from({ length: 7 }, () => []);
  const glyphOf: number[] = [];
  glyphs.forEach((g, gi) => {
    if (gi > 0) {
      for (let r = 0; r < 7; r++) rows[r].push(false);
      glyphOf.push(-1);
    }
    for (let c = 0; c < g[0].length; c++) {
      for (let r = 0; r < 7; r++) rows[r].push(g[r][c] === '1');
      glyphOf.push(gi);
    }
  });
  return { rows, glyphOf };
}

/** Deterministic 0..1 noise per card (seat shade). */
const noise = (r: number, c: number) => {
  const x = Math.sin(r * 127.1 + c * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const OFF = ['#262523', '#2A2927', '#2E2D2A'];

/**
 * The stand holding up the number: a full-width block of cards, the stat spelled in raised cards
 * (team colour), every other card a dark seat. `colorAt(col, cols, glyph)` paints raised cards.
 */
export const Stand: React.FC<{
  text: string;
  colorAt: (col: number, cols: number, glyph: number) => string;
  top: number;
  maxHeight: number;
  maxCell?: number;
  delay?: number;
}> = ({ text, colorAt, top, maxHeight, maxCell = 44, delay = 0 }) => {
  const { rows: bm, glyphOf } = standBitmap(text);
  const gw = bm[0]?.length ?? 0;
  const ROWS = 9;
  const W = 1080;
  const cell = Math.max(12, Math.floor(Math.min(maxCell, (W - 24) / (gw + 2), maxHeight / ROWS)));
  const cols = Math.floor(W / cell);
  const off = Math.floor((cols - gw) / 2);
  const gap = Math.max(3, Math.round(cell * 0.14));
  const size = cell - gap;
  const rows: React.ReactNode[] = [];
  for (let r = 0; r < ROWS; r++) {
    const cards: React.ReactNode[] = [];
    for (let c = 0; c < cols; c++) {
      const gr = r - 1;
      const gc = c - off;
      const on = gr >= 0 && gr < 7 && gc >= 0 && gc < gw && bm[gr][gc];
      const fill = on ? colorAt(gc, gw, glyphOf[gc]) : OFF[Math.floor(noise(r, c) * OFF.length)];
      cards.push(<rect key={c} x={c * cell + gap / 2} y={r * cell + gap / 2} width={size} height={size} fill={fill} />);
    }
    rows.push(
      <g key={r} className="hcw-card-row" style={d(delay + r * 45)}>
        {cards}
      </g>
    );
  }
  return (
    <div className="hcw-stand" style={{ top, height: ROWS * cell }} aria-label={text} role="img">
      <svg width={cols * cell} height={ROWS * cell} viewBox={`0 0 ${cols * cell} ${ROWS * cell}`}>
        {rows}
      </svg>
    </div>
  );
};

/** Height the stand will take for `text` (to place what follows). */
export function standHeight(text: string, maxHeight: number, maxCell = 44): number {
  const gw = standBitmap(text).rows[0]?.length ?? 0;
  const cell = Math.max(12, Math.floor(Math.min(maxCell, (1080 - 24) / (gw + 2), maxHeight / 9)));
  return cell * 9;
}

/* --------------------------------------------------------------- scarf */

export const Scarf: React.FC<{
  team: WrappedTeam | null;
  top: number;
  height: number;
  delay?: number;
  children?: React.ReactNode;
}> = ({ team, top, height, delay = 0, children }) => {
  const p = paint(team);
  return (
    <div className="hcw-scarf hcw-a-chase" style={{ top, height, ...p.style, ...d(delay) }}>
      <span className="hcw-fringe hcw-fringe-l" />
      <span className="hcw-fringe hcw-fringe-r" />
      <div className="hcw-scarf-body">{children}</div>
    </div>
  );
};

/* --------------------------------------------------------------- bunting */

/** A string of pennants in the clubs' colours, sagging across the slide. */
export const Bunting: React.FC<{
  colors: string[];
  top: number;
  flip?: boolean;
  delay?: number;
}> = ({ colors, top, flip, delay = 0 }) => {
  const W = 1080;
  const n = 12;
  const y0 = 24;
  const sag = 70;
  const yAt = (x: number) => y0 + sag * 4 * (x / W) * (1 - x / W);
  const w = W / n;
  const pal = colors.length ? colors : ['#FFFFFF'];
  return (
    <div className="hcw-bunting hcw-a-chase" style={{ top, transform: flip ? 'scaleY(-1)' : undefined, ...d(delay) }} aria-hidden>
      <svg viewBox={`0 0 ${W} 200`} preserveAspectRatio="none">
        <path d={`M-10 ${yAt(0) - 4} Q ${W / 2} ${y0 + sag * 2} ${W + 10} ${yAt(W) - 4}`} stroke="#A3A099" strokeWidth="3" fill="none" />
        {Array.from({ length: n }, (_, i) => {
          const x1 = i * w + 6;
          const x2 = (i + 1) * w - 6;
          const xm = (x1 + x2) / 2;
          return <path key={i} d={`M${x1} ${yAt(x1)}L${x2} ${yAt(x2)}L${xm} ${yAt(xm) + 104}Z`} fill={pal[i % pal.length]} />;
        })}
      </svg>
    </div>
  );
};
