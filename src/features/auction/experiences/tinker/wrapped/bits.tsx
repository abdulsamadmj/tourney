import React, { useState } from 'react';
import { monogram, readableInk, teamFill } from '@/features/auction/live/teamIdentity';
import { WrappedLogo, teamColor } from '@/features/auction/wrapped/parts';
import { fmtTkn, type WrappedPlayer, type WrappedTeam } from '@/features/auction/wrapped/contract';

/* ==========================================================================
   Tinker Wrapped bits: team paint on white paper, the square crest, the hung photo,
   the paper (grid, ruler, crop marks) and small text helpers.
   ========================================================================== */

export const TK_PAPER = '#FFFFFF';
export const TK_INK = '#000000';

/** Flat team fill on white (secondary when the primary would vanish on paper; stable fallback when unset). */
export function fillOf(team: WrappedTeam | null | undefined): string {
  if (!team) return TK_INK;
  const primary = teamColor(team);
  return teamFill({ primary_color: primary, secondary_color: team.secondary ?? '' }, TK_PAPER) || primary;
}
export const inkOn = (hex: string) => readableInk(hex, TK_INK);

/** "1,250" (the number part of fmtTkn, same grouping). */
export const num = (n: number) => fmtTkn(n).replace(/\s*TKN$/, '');

const POS: Record<string, string> = {
  GK: 'GK',
  DEF: 'DEF',
  MID: 'MID',
  FWD: 'FWD',
  ALL_ROUNDER: 'ALL',
};
export const posShort = (p: string | null | undefined) => (p ? (POS[p] ?? p.replace(/_/g, ' ').slice(0, 3).toUpperCase()) : '');

/** "Arjun Menon" -> "Menon"; one word stays as is. */
export function surname(full: string | null | undefined): string {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join(' ') : (parts[0] ?? '');
}

/** Square crest: the uploaded badge as it is (no paper square or border), else a flat team square with the Anton monogram. */
export const Crest: React.FC<{
  team: WrappedTeam | null | undefined;
  size: number;
  style?: React.CSSProperties;
}> = ({ team, size, style }) => {
  const [broken, setBroken] = useState(false);
  if (team?.logoUrl && !broken) {
    return <WrappedLogo src={team.logoUrl} size={size} className="tkw-logo" style={style} onError={() => setBroken(true)} />;
  }
  const fill = team ? fillOf(team) : TK_PAPER;
  return (
    <span
      className="tkw-crest"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.46,
        background: fill,
        color: team ? inkOn(fill) : '#9a9a9a',
        ...style,
      }}
      aria-hidden
    >
      {team ? monogram(team.name) : '--'}
    </span>
  );
};

/** The hung photo: 4:5, -3deg, ink frame, pink tape, hard shadow in the team colour. Initials when there is no photo. */
export const HungPhoto: React.FC<{
  player: WrappedPlayer;
  team: WrappedTeam | null;
  width: number;
  delay?: number;
}> = ({ player, team, width, delay = 0 }) => {
  const [broken, setBroken] = useState(false);
  const h = Math.round(width * 1.25);
  return (
    <div
      className="tkw-hang tkw-a-press"
      style={
        {
          width,
          height: h,
          ['--team' as string]: team ? fillOf(team) : TK_INK,
          ['--d' as string]: `${delay}ms`,
        } as React.CSSProperties
      }
    >
      {player.photoUrl && !broken ? (
        <img src={player.photoUrl} alt="" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <span className="tkw-hang-none" style={{ fontSize: width * 0.36 }}>
          {monogram(player.name)}
        </span>
      )}
      <span className="tkw-tape tkw-a-tape" style={{ ['--d' as string]: `${delay + 540}ms` } as React.CSSProperties} />
    </div>
  );
};

/**
 * The badge as a part card: square, tilted like the photo, tape and team shadow. An uploaded logo
 * is shown as it is instead (no card, tape or shadow), at the card's size.
 */
export const BadgeCard: React.FC<{
  team: WrappedTeam;
  size: number;
  delay?: number;
  /** Max width of a logo as a multiple of `size`. */
  wide?: number;
}> = ({ team, size, delay = 0, wide = 1 }) => {
  const [broken, setBroken] = useState(false);
  if (team.logoUrl && !broken) {
    return <WrappedLogo src={team.logoUrl} size={size} wide={wide} className="tkw-a-fade" style={d(delay)} onError={() => setBroken(true)} />;
  }
  return (
    <div
      className="tkw-hang tkw-hang-card tkw-a-press"
      style={
        {
          width: size,
          height: size,
          ['--team' as string]: fillOf(team),
          ['--d' as string]: `${delay}ms`,
        } as React.CSSProperties
      }
    >
      <Crest team={team} size={Math.round(size * 0.72)} />
      <span className="tkw-tape tkw-a-tape" style={{ ['--d' as string]: `${delay + 540}ms` } as React.CSSProperties} />
    </div>
  );
};

/** Ruler ticks down the left edge: a short tick every 18px, a long one on each 90px grid line. */
const RULER_PATH = (() => {
  let d = '';
  for (let y = 0; y <= 1920; y += 18) {
    const len = y % 90 === 0 ? 26 : y % 45 === 0 ? 17 : 10;
    d += `M0 ${y + 0.5}H${len}`;
  }
  return d;
})();

/** Graph paper, ruler, crop marks on the Instagram safe area. */
export const Paper: React.FC = () => (
  <>
    <div className="tkw-grid" aria-hidden />
    <svg className="tkw-ruler" viewBox="0 0 34 1920" aria-hidden>
      <path d={RULER_PATH} stroke="#000" strokeOpacity="0.35" strokeWidth="1.5" fill="none" />
    </svg>
    <span className="tkw-crop" data-c="tl" aria-hidden />
    <span className="tkw-crop" data-c="tr" aria-hidden />
    <span className="tkw-crop" data-c="bl" aria-hidden />
    <span className="tkw-crop" data-c="br" aria-hidden />
  </>
);

/** Delay helper for the entrance classes. */
export const d = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as React.CSSProperties;
