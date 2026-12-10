import React from 'react';
import type { Player, Team } from '@/types/database.types';
import { PositionBadge, Tag } from './Badge';
import { Crest, useCrestColors } from './Crest';
import { CaptainBadge } from './CaptainBadge';
import { useResolvedBadge } from '@/features/auction/live/teamBadge';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null; captain_player_id?: string | null };

interface PlayerCardProps {
  player: Player;
  price?: number | null;
  teamName?: string;
  badgeLabel?: string;
  /** Makes the card a button (role, tab stop, Enter / Space). Gets the card element. */
  onClick?: (card: HTMLElement) => void;
  /** With onClick: the popup the card opens (`aria-haspopup`), e.g. 'dialog'. */
  hasPopup?: 'dialog';
  /** Accessible name when the card is a button (default: its text). */
  ariaLabel?: string;
  /** Extra data attributes for the card element (e.g. `data-player-card`). */
  dataAttrs?: Record<`data-${string}`, string>;
  isCompact?: boolean;
  /** Team for the crest and the photo tint (optional; falls back to `teamName`). */
  team?: TeamLike | null;
  /** Show the photo in full colour (default: team-tinted, colour on hover). */
  fullColor?: boolean;
  /** The team's captain: the "C" after the name (default: the player's own `is_captain`, or the card's team captain). */
  captain?: boolean;
  className?: string;
}

/**
 * Enter / Space handler for a `role="button"` element (a native <button> needs none). Keys pressed
 * on a control nested inside (a link, a button) are left to that control.
 */
export function activateOnKey(onActivate: (el: HTMLElement) => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onActivate(e.currentTarget);
    }
  };
}

const FOCUS_RING = 'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();
}

/** Team-tinted portrait: luminosity blend over the team colour, colour layer fades in on hover. */
export const PlayerPhoto: React.FC<{
  player: Pick<Player, 'full_name' | 'photo_url'>;
  fill?: string;
  fullColor?: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ player, fill, fullColor, className = '', style }) => (
  <div
    className={`tf-photo ${className}`}
    data-color={fullColor ? '' : undefined}
    style={{ ...(fill ? ({ '--photo-fill': fill } as React.CSSProperties) : {}), ...style }}
  >
    {player.photo_url ? (
      <>
        <img src={player.photo_url} alt="" className="tf-photo-tone" loading="lazy" decoding="async" />
        <img src={player.photo_url} alt={player.full_name} className="tf-photo-color" loading="lazy" decoding="async" />
      </>
    ) : (
      <span className="absolute inset-0 grid place-items-center font-display font-extrabold text-muted text-[clamp(18px,40%,64px)]">
        {initials(player.full_name)}
      </span>
    )}
  </div>
);

export const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  price,
  teamName,
  badgeLabel,
  onClick,
  hasPopup,
  ariaLabel,
  dataAttrs,
  isCompact = false,
  team,
  fullColor,
  captain,
  className = '',
}) => {
  const { fill } = useCrestColors(team?.primary_color, team?.secondary_color);
  const isCap = captain ?? (team?.captain_player_id ? team.captain_player_id === player.id : !!player.is_captain);
  const hasPrice = price !== undefined && price !== null;
  const clubName = team?.name ?? teamName;
  // A club badge goes in the card body, not on the team-tinted photo (it would vanish into its own
  // colours there); the monogram crest keeps its corner on the photo.
  const logoInBody = useResolvedBadge(team?.name ? { name: team.name, logo_url: team.logo_url } : null).kind === 'logo';
  const interactive = onClick
    ? {
        role: 'button' as const,
        tabIndex: 0,
        'aria-haspopup': hasPopup,
        'aria-label': ariaLabel,
        onClick: (e: React.MouseEvent<HTMLElement>) => onClick(e.currentTarget),
        onKeyDown: activateOnKey(onClick),
        ...dataAttrs,
      }
    : {};

  if (isCompact) {
    return (
      <div
        {...interactive}
        className={`tf-player-card !flex-row items-center gap-3 p-2 pr-3 ${onClick ? `cursor-pointer hover:bg-surface-2 ${FOCUS_RING}` : ''} ${className}`}
      >
        <PlayerPhoto player={player} fill={fill} fullColor={fullColor} className="w-11 h-11 shrink-0 !m-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-sm text-ink truncate">{player.full_name}</span>
            {isCap && <CaptainBadge size={15} />}
            <PositionBadge position={player.position} className="shrink-0" />
          </div>
          <p className="text-xs text-muted truncate mt-0.5">
            {clubName ? clubName : player.nickname ? player.nickname : `Rating ${player.rating}`}
          </p>
        </div>
        {hasPrice && (
          <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-ink">
            {price}
            <span className="text-[10px] text-muted ml-1">TKN</span>
          </span>
        )}
      </div>
    );
  }

  return (
    <article {...interactive} className={`tf-player-card group ${onClick ? `cursor-pointer ${FOCUS_RING}` : ''} ${className}`}>
      <div className="relative">
        <PlayerPhoto
          player={player}
          fill={fill}
          fullColor={fullColor}
          className="aspect-[4/5]"
          style={{ clipPath: 'polygon(0 0, 100% 0, 100% 90%, 0 100%)' }}
        />
        {/* Rating plate */}
        <div className="absolute left-0 top-0 bg-bg text-ink px-2.5 pt-2 pb-1.5 flex flex-col items-center">
          <span className="font-display font-extrabold text-[30px] leading-none tabular-nums">{player.rating}</span>
          <span className="tf-label !text-[9px] mt-1">OVR</span>
        </div>
        {(team || teamName) && !logoInBody && (
          <span className="absolute right-2.5 top-2.5 flex">
            <Crest team={team ?? { name: teamName }} size={30} />
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 p-3.5 pt-2.5 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 min-w-0">
          <span className="flex items-center gap-2.5">
            <PositionBadge position={player.position} />
            {player.player_number != null && (
              <span className="font-mono text-[11px] text-muted tabular-nums">#{player.player_number}</span>
            )}
          </span>
          {(badgeLabel || logoInBody) && (
            <span className="flex items-center gap-2 ml-auto">
              {badgeLabel && (
                <Tag tone="muted" plain>
                  {badgeLabel}
                </Tag>
              )}
              {logoInBody && team && <Crest team={team} size={26} />}
            </span>
          )}
        </div>
        <h4 className="font-display font-extrabold uppercase text-[21px] leading-[0.95] text-ink line-clamp-2 [overflow-wrap:anywhere]">
          {player.full_name}
          {isCap && <CaptainBadge size={18} className="ml-1.5 -translate-y-0.5" />}
        </h4>
        {player.nickname && <p className="text-xs text-muted italic truncate -mt-0.5">{player.nickname}</p>}
        {clubName && !badgeLabel && <p className="text-xs text-muted truncate">{clubName}</p>}

        {hasPrice && (
          <div className="mt-auto pt-2.5 border-t border-line flex items-baseline justify-between">
            <span className="tf-label !text-[10px]">Fee</span>
            <span className="font-mono text-sm font-bold tabular-nums text-ink">
              {price} <span className="text-[10px] text-muted">TKN</span>
            </span>
          </div>
        )}
      </div>
    </article>
  );
};
