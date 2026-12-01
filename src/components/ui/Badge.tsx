import React from 'react';
import type { PlayerPosition, MatchStatus, AuctionPlayerStatus } from '@/types/database.types';

export const PositionBadge: React.FC<{ position: PlayerPosition; className?: string }> = ({ position, className = '' }) => {
  const styles: Record<PlayerPosition, string> = {
    GK: 'bg-amber-50 text-amber-800 border-amber-300',
    DEF: 'bg-blue-50 text-blue-800 border-blue-300',
    MID: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    FWD: 'bg-rose-50 text-rose-800 border-rose-300',
    ALL_ROUNDER: 'bg-purple-50 text-purple-800 border-purple-300',
  };

  const labels: Record<PlayerPosition, string> = {
    GK: 'Goalkeeper',
    DEF: 'Defender',
    MID: 'Midfielder',
    FWD: 'Forward',
    ALL_ROUNDER: 'All-Rounder',
  };

  return (
    <span
      title={labels[position]}
      className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold tracking-wider font-display uppercase ${styles[position]} ${className}`}
    >
      {position}
    </span>
  );
};

export const MatchStatusBadge: React.FC<{ status: MatchStatus; minute?: number }> = ({ status, minute }) => {
  if (status === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-300 text-rose-700 text-xs font-bold tracking-wide animate-pulse">
        <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping inline-block" />
        LIVE {minute ? `${minute}'` : ''}
      </span>
    );
  }

  if (status === 'completed') {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold">
        FT
      </span>
    );
  }

  if (status === 'postponed' || status === 'cancelled') {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-xs font-semibold uppercase">
        {status}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
      Scheduled
    </span>
  );
};

export const AuctionStatusBadge: React.FC<{ status: AuctionPlayerStatus }> = ({ status }) => {
  const styles: Record<AuctionPlayerStatus, { label: string; style: string }> = {
    upcoming: { label: 'Upcoming', style: 'bg-slate-100 border-slate-300 text-slate-700' },
    in_ring: { label: 'IN RING', style: 'bg-emerald-50 border-emerald-500 text-emerald-800 animate-pulse font-bold' },
    sold: { label: 'SOLD', style: 'bg-cyan-50 border-cyan-400 text-cyan-800 font-bold' },
    unsold: { label: 'UNSOLD', style: 'bg-rose-50 border-rose-300 text-rose-800' },
    passed: { label: 'PASSED', style: 'bg-amber-50 border-amber-300 text-amber-800' },
  };

  const item = styles[status] || styles.upcoming;

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-xs tracking-wider uppercase font-display ${item.style}`}>
      {item.label}
    </span>
  );
};
