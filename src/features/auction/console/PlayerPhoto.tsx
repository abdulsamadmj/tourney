import React, { useState } from 'react';
import type { Player } from '@/types/database.types';

/** Player headshot, top-anchored, with an initials fallback. Fills its box. */
export const PlayerPhoto: React.FC<{ player: Player | null | undefined; className?: string }> = ({
  player,
  className = '',
}) => {
  const [broken, setBroken] = useState(false);
  const initials = (player?.full_name ?? '?')
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className={`relative overflow-hidden bg-surface-2 ${className}`}>
      {player?.photo_url && !broken ? (
        <img
          src={player.photo_url}
          alt={player.full_name}
          className="absolute inset-0 h-full w-full object-cover object-top"
          onError={() => setBroken(true)}
          draggable={false}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center font-display font-bold text-muted" style={{ fontSize: '2em' }}>
          {initials}
        </div>
      )}
    </div>
  );
};
