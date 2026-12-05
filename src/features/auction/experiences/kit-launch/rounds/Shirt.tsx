import React, { useId } from 'react';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, monogram, useResolvedBadge } from '../../../live';
import { badgeAttrs } from '../../../console/TeamBadge';
import { KL_INK, fillOf, inkOn } from '../shared';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

/** Body, collar and cuffs of a flat football shirt (viewBox 0 0 200 220). */
export const SHIRT_BODY = 'M75 6 Q100 24 125 6 L147 12 L197 47 L179 85 L155 69 L157 213 L43 213 L45 69 L21 85 L3 47 L53 12 Z';
const COLLAR = 'M75 6 Q100 24 125 6 L119 4 Q100 15 81 4 Z';
const CUFF_R = 'M197 47 L179 85 L170 80 L188 42 Z';
const CUFF_L = 'M3 47 L21 85 L30 80 L12 42 Z';
const HEM = 'M43 205 L157 205 L157 213 L43 213 Z';
const STITCH = 'M48 200 L152 200 M28 76 L44 66 M172 76 L156 66 M52 18 Q76 30 80 10 M148 18 Q124 30 120 10';

/**
 * A flat football shirt in a club's colours (primary body, secondary collar, cuffs and hem), or
 * the unbranded studio sample (`team` null). Front: the crest block on the chest. Back: the
 * surname over the number, the way it is printed. Stitch lines are dashed seams.
 */
export const Shirt: React.FC<{
  team: TeamLike | null;
  face: 'front' | 'back';
  name?: string;
  number?: number | string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ team, face, name, number, className, style }) => {
  const id = useId().replace(/:/g, '');
  const body = team ? fillOf(team) : '#DCE3E6';
  const second = team ? (team.secondary_color && team.secondary_color.toLowerCase() !== body.toLowerCase() ? team.secondary_color : KL_INK) : '#C4CDD1';
  const ink = team ? inkOn(body) : '#8A93A0';
  const crestInk = team ? inkOn(second) : '#8A93A0';
  const surname = (name ?? '').toUpperCase();
  const num = number != null ? String(number) : '?';
  const badge = useResolvedBadge(team);
  return (
    <svg viewBox="0 0 200 220" className={className} style={style} aria-hidden="true">
      <defs>
        <clipPath id={`ks${id}`}>
          <path d={SHIRT_BODY} />
        </clipPath>
        <linearGradient id={`kg${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#000" stopOpacity="0.16" />
          <stop offset="0.22" stopColor="#000" stopOpacity="0" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.08" />
          <stop offset="0.8" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#ks${id})`}>
        <path d={SHIRT_BODY} fill={body} />
        <path d={CUFF_R} fill={second} />
        <path d={CUFF_L} fill={second} />
        <path d={HEM} fill={second} />
        {/* fabric: fine knit lines and soft folds */}
        <rect x="0" y="0" width="200" height="220" fill={`url(#kg${id})`} />
        <path d="M70 90 Q78 140 66 200 M132 100 Q124 150 136 205" stroke="#000" strokeOpacity="0.07" strokeWidth="5" fill="none" />
      </g>
      <path d={COLLAR} fill={second} />
      <path d={STITCH} stroke={ink} strokeOpacity="0.35" strokeWidth="1.1" strokeDasharray="3 2.4" fill="none" className="klr-stitch" />
      {face === 'front' ? (
        team && badge.kind === 'logo' ? (
          // The club badge on the chest: a small neutral patch with the secondary edge.
          <g transform="translate(116 42)" {...badgeAttrs(badge)}>
            <rect width="30" height="30" fill="var(--badge-plate)" stroke={second} strokeWidth="2" />
            <image href={badge.src} x="3.5" y="3.5" width="23" height="23" preserveAspectRatio="xMidYMid meet" onError={() => markBadgeFailed(badge.src)} />
          </g>
        ) : team ? (
          <g transform="translate(118 44)">
            <rect width="26" height="26" fill={second} />
            <rect y="23.5" width="26" height="2.5" fill={body} opacity="0.6" />
            <text x="13" y="17.5" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={monogram(team.name).length > 1 ? 11 : 14} fill={crestInk} style={{ fontStretch: '75%' }}>
              {monogram(team.name)}
            </text>
          </g>
        ) : (
          <rect x="118" y="44" width="26" height="26" fill="none" stroke="#B5BEC3" strokeWidth="1.4" strokeDasharray="3 2.4" />
        )
      ) : (
        <g fill={ink} fontFamily="var(--font-display)" fontWeight={800} textAnchor="middle" style={{ fontStretch: '75%' }}>
          {surname && (
            <text x="100" y="66" fontSize="20" letterSpacing="1" textLength={Math.min(104, surname.length * 13)} lengthAdjust="spacingAndGlyphs">
              {surname}
            </text>
          )}
          <text x="100" y="166" fontSize={num.length > 1 ? 92 : 100} letterSpacing="-3">
            {num}
          </text>
        </g>
      )}
    </svg>
  );
};

/** A wire hanger (sits above the collar). */
export const Hanger: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 200 60" className={className} aria-hidden="true">
    <path d="M100 4 Q112 4 112 14 Q112 22 102 26 L100 30 L54 54 L146 54 L100 30" fill="none" stroke="var(--ink)" strokeWidth="3.4" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);
