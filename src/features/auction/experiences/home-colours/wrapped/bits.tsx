import React, { useState } from 'react';
import { teamColor } from '@/features/auction/wrapped/parts';
import { fmtTkn, type WrappedPlayer, type WrappedTeam } from '@/features/auction/wrapped/contract';
import { monogram } from '@/features/auction/live';
import { Digits, Roundel, fillOf as stageFill, inkOn, splitName } from '../shared';

/* ==========================================================================
   Home Colours Wrapped bits. The slides are stills of the Home Colours stage, so they draw
   with the stage's own pieces: its Roundel crest (monogram only: logos go bare), its fixed-slot Digits
   for the hero number, its fill / ink maths for team colour. What the stage builds with
   container units is rebuilt here in fixed 1080 x 1920 pixels (see DESIGN.md).
   ========================================================================== */

export { inkOn, splitName };

export const HC_BG = '#181716';
export const HC_SURFACE = '#222220';
export const HC_S2 = '#32312F';
export const HC_LINE = '#484642';
export const HC_MUTED = '#A3A099';

type StageTeam = { name: string; primary_color: string; secondary_color: string; logo_url: string | null };

/** WrappedTeam as the stage's team shape (colours fall back to a stable one per name). */
export function stageTeam(team: WrappedTeam): StageTeam {
  return { name: team.name, primary_color: teamColor(team), secondary_color: team.secondary ?? '', logo_url: team.logoUrl };
}

/** The flat colour the board turns for this club (the stage's fill rule), graphite surface without one. */
export function fillOf(team: WrappedTeam | null | undefined): string {
  if (!team) return HC_S2;
  return stageFill(stageTeam(team)) ?? teamColor(team);
}

/** Band paint: background + ink, as the stage's hero band does it. */
export function bandOf(team: WrappedTeam | null | undefined): { bg: string; ink: string } {
  const bg = fillOf(team);
  return { bg, ink: team ? inkOn(bg) : '#FFFFFF' };
}

/** The club's second colour for the ceremony's top stripe (primary when the fill already is the secondary). */
export function stripeOf(team: WrappedTeam | null | undefined): string {
  if (!team) return HC_LINE;
  const fill = fillOf(team);
  const sec = team.secondary && team.secondary.toLowerCase() !== fill.toLowerCase() ? team.secondary : teamColor(team);
  return sec.toLowerCase() === fill.toLowerCase() ? '#FFFFFF' : sec;
}

/** "1,250" (the number part of fmtTkn, same grouping). */
export const num = (n: number) => fmtTkn(n).replace(/\s*TKN$/, '');

/** The stage timer's face: 142 -> "02:22", 16 -> "00:16", 3725 -> "1:02:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const p = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
}

/** Entrance delay for the CSS entrance classes. */
export const d = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as React.CSSProperties;

/* --------------------------------------------------------------- crest */

/**
 * A club's mark at a fixed box size. Owner rule: an uploaded logo is shown as it is, never inside
 * a circle, ring, plate or border, only capped at the box's width and height (natural aspect,
 * never cropped). Without a logo (or when it fails to load) it is the stage's monogram Roundel.
 */
export const Crest: React.FC<{ team: WrappedTeam | null; size: number; ring?: boolean; className?: string; style?: React.CSSProperties }> = ({
  team,
  size,
  ring,
  className = '',
  style,
}) => {
  const [broken, setBroken] = useState(false);
  const logo = team?.logoUrl?.trim();
  if (team && logo && logo !== 'null' && !broken) {
    return (
      <span className={`hcw-crest hcw-logo ${className}`} style={{ width: size, height: size, ...style }} data-logo="">
        <img src={logo} alt="" draggable={false} onError={() => setBroken(true)} style={{ maxWidth: size, maxHeight: size }} />
      </span>
    );
  }
  const st = team ? { ...stageTeam(team), logo_url: null } : null;
  return (
    <span className={`hcw-crest ${className}`} style={{ width: size, height: size, ...style }}>
      <Roundel team={st} ring={ring} style={{ width: size, height: size }} />
    </span>
  );
};

/** Tournament mark: its logo as it is (capped, uncropped), else a white roundel with its monogram. */
export const TournamentCrest: React.FC<{ name: string; logoUrl: string | null; size: number }> = ({ name, logoUrl, size }) => {
  const [broken, setBroken] = useState(false);
  if (logoUrl && !broken) {
    return (
      <span className="hcw-crest hcw-logo" style={{ width: size, height: size }} data-logo="">
        <img src={logoUrl} alt="" draggable={false} onError={() => setBroken(true)} style={{ maxWidth: size, maxHeight: size }} />
      </span>
    );
  }
  const mono = monogram(name);
  return (
    <span className="hcw-crest" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
        <circle cx="50" cy="50" r="50" fill="#FFFFFF" />
        <circle cx="50" cy="50" r="44" fill={HC_BG} />
        <circle cx="50" cy="50" r="40.5" fill="none" stroke="#FFFFFF" strokeWidth="3.4" />
        <text x="50" y="51" dominantBaseline="central" textAnchor="middle" fontFamily="Outfit, ui-sans-serif, system-ui, sans-serif" fontWeight={900} fontSize={mono.length > 1 ? 34 : 44} fill="#FFFFFF" letterSpacing="-0.5">
          {mono}
        </text>
      </svg>
    </span>
  );
};

/* --------------------------------------------------------------- photo */

/**
 * The stage's portrait: right-aligned 900:1100 block, settling from 1.06, graded into the graphite
 * on the left, top and bottom. `dim` is the unsold state (the stage greys the photo with a filter;
 * slides may not use filters, so it is dimmed under graphite instead).
 */
export const Photo: React.FC<{ player: WrappedPlayer; top: number; height: number; dim?: boolean; full?: boolean; delay?: number }> = ({
  player,
  top,
  height,
  dim,
  full,
  delay = 0,
}) => {
  const [broken, setBroken] = useState(false);
  const has = !!player.photoUrl && !broken;
  return (
    <div className="hcw-photo" data-full={full ? '' : undefined} style={{ top, height, width: full ? 1080 : Math.round((height * 900) / 1100) }}>
      <div className="hcw-photo-move hcw-a-settle" style={d(delay)}>
        {has ? (
          <img src={player.photoUrl!} alt="" draggable={false} onError={() => setBroken(true)} />
        ) : (
          <span className="hcw-photo-none" style={{ fontSize: Math.round(height * 0.5) }}>
            {(player.name || '?').charAt(0)}
          </span>
        )}
      </div>
      {dim && <span className="hcw-photo-dim" />}
      <span className="hcw-photo-fade" />
    </div>
  );
};

/* --------------------------------------------------------------- numbers */

/** Width of a Digits string in em (digit slot 0.6em, separator slot 0.28em). */
export const digitsEm = (s: string) => [...s].reduce((a, c) => a + (/\d/.test(c) ? 0.6 : 0.28), 0);

/**
 * The hero number as the stage sets it: Outfit 900 in fixed digit slots, 0.74 line height, sized
 * to `max` px or less so it fits `budget` px of width. A leading "+" is set at its own width.
 */
export const BigNum: React.FC<{ value: string; max: number; budget: number; className?: string; style?: React.CSSProperties }> = ({
  value,
  max,
  budget,
  className = '',
  style,
}) => {
  const plus = value.startsWith('+');
  const body = plus ? value.slice(1) : value;
  const em = digitsEm(body) + (plus ? 0.56 : 0);
  const fs = Math.floor(Math.min(max, budget / Math.max(0.6, em)));
  return (
    <span className={`hcw-num ${className}`} style={{ fontSize: fs, ...style }} aria-label={value}>
      {plus && (
        <span className="hcw-num-plus" aria-hidden="true">
          +
        </span>
      )}
      <Digits value={body} />
    </span>
  );
};

/** Font size for a hero number before rendering (to place what sits beside it). */
export function bigNumSize(value: string, max: number, budget: number): number {
  const plus = value.startsWith('+');
  const em = digitsEm(plus ? value.slice(1) : value) + (plus ? 0.56 : 0);
  return Math.floor(Math.min(max, budget / Math.max(0.6, em)));
}
