import React from 'react';
import type { Player } from '@/types/database.types';
import { PositionBadge } from './Badge';

interface PlayerCardProps {
  player: Player;
  price?: number | null;
  teamName?: string;
  badgeLabel?: string;
  onClick?: () => void;
  isCompact?: boolean;
}

export const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  price,
  teamName,
  badgeLabel,
  onClick,
  isCompact = false,
}) => {
  const stats = player.stats || {};

  if (isCompact) {
    return (
      <div
        onClick={onClick}
        className={`flex items-center gap-3 p-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 shadow-sm transition-all ${
          onClick ? 'cursor-pointer hover:bg-slate-50' : ''
        }`}
      >
        <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 flex-shrink-0 border border-slate-200">
          {player.photo_url ? (
            <img src={player.photo_url} alt={player.full_name} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center font-display font-bold text-slate-400">
              {player.full_name.charAt(0)}
            </div>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-slate-900 truncate">{player.full_name}</span>
            <PositionBadge position={player.position} />
          </div>
          <p className="text-xs text-slate-500 truncate">
            {teamName ? teamName : player.nickname ? `"${player.nickname}"` : `Rating: ${player.rating}`}
          </p>
        </div>
        {price !== undefined && price !== null && (
          <div className="text-right flex-shrink-0">
            <span className="text-xs font-mono font-bold text-emerald-600">{price} TKN</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      className={`group relative rounded-2xl bg-white border border-slate-200 hover:border-emerald-500 transition-all duration-300 overflow-hidden shadow-sm hover:shadow-md ${
        onClick ? 'cursor-pointer hover:-translate-y-1' : ''
      }`}
    >
      {/* Top Banner with Rating & Position */}
      <div className="relative p-4 pb-2 flex items-start justify-between z-10">
        <div>
          <div className="text-2xl font-black font-display text-slate-900 tracking-tighter flex items-baseline gap-1">
            {player.rating}
            <span className="text-[10px] text-emerald-600 font-sans tracking-widest font-normal uppercase">OVR</span>
          </div>
          <PositionBadge position={player.position} className="mt-1" />
        </div>

        {badgeLabel ? (
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-display">
            {badgeLabel}
          </span>
        ) : teamName ? (
          <span className="text-[11px] font-medium text-slate-500 max-w-[120px] truncate">
            {teamName}
          </span>
        ) : null}
      </div>

      {/* Player Photo */}
      <div className="relative h-44 w-full flex items-center justify-center overflow-hidden bg-slate-100">
        {player.photo_url ? (
          <img
            src={player.photo_url}
            alt={player.full_name}
            className="h-full w-full object-cover object-top group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <div className="w-24 h-24 rounded-full bg-slate-200 border-2 border-slate-300 flex items-center justify-center text-3xl font-bold font-display text-slate-400">
            {player.full_name.charAt(0)}
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-white via-transparent to-transparent opacity-80" />
      </div>

      {/* Info & Stats */}
      <div className="relative p-4 pt-1 z-10 bg-white">
        <div className="mb-3">
          <h4 className="text-base font-bold text-slate-900 tracking-tight truncate group-hover:text-emerald-700 transition-colors">
            {player.full_name}
          </h4>
          {player.nickname && (
            <p className="text-xs text-emerald-700 font-medium italic truncate">"{player.nickname}"</p>
          )}
        </div>

        {/* 5-Attribute Mini Stat Bar */}
        <div className="grid grid-cols-5 gap-1.5 py-2 px-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center font-display">
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase">PAC</div>
            <div className="text-xs font-bold text-slate-800">{stats.pace ?? 70}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase">SHO</div>
            <div className="text-xs font-bold text-slate-800">{stats.shooting ?? 70}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase">PAS</div>
            <div className="text-xs font-bold text-slate-800">{stats.passing ?? 70}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase">DEF</div>
            <div className="text-xs font-bold text-slate-800">{stats.defense ?? 70}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase">PHY</div>
            <div className="text-xs font-bold text-slate-800">{stats.physical ?? 70}</div>
          </div>
        </div>

        {/* Price / Assignment Footer */}
        {price !== undefined && price !== null && (
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[11px] text-slate-500 uppercase tracking-wider">Acquisition Price</span>
            <span className="text-xs font-mono font-bold text-emerald-700">{price} Tokens</span>
          </div>
        )}
      </div>
    </div>
  );
};
