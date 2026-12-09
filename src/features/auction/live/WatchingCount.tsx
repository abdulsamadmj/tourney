import React, { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { BACKEND } from '@/lib/backend';
import { subscribeViewers } from '@/lib/cloudflare/realtime';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';

/**
 * How many screens are watching the tournament live (owner, 2026-12-10): the live room's count of
 * open tabs (big screens, captain phones, public pages), pushed on connects and closes. Null on
 * the demo backend and while the socket is down.
 */
export function useWatchingCount(tournamentId?: string | null): number | null {
  const ctxId = useOptionalTournament()?.tournament.id;
  const id = tournamentId ?? ctxId ?? null;
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (!id || BACKEND !== 'cloudflare') return;
    return subscribeViewers(id, setN);
  }, [id]);
  return n;
}

/** "👁 128 watching" in the theme's ink; nothing until the count is known. */
export const WatchingCount: React.FC<{ tournamentId?: string | null; className?: string; style?: React.CSSProperties }> = ({ tournamentId, className = '', style }) => {
  const n = useWatchingCount(tournamentId);
  if (n === null || n < 1) return null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest tabular-nums ${className}`}
      style={style}
      aria-live="polite"
      data-testid="watching-count"
      title="Screens open on this tournament right now"
    >
      <Eye className="w-3.5 h-3.5" aria-hidden />
      {n.toLocaleString()} watching
    </span>
  );
};

/** The big screen's corner pill (shared design: theme tokens, so every theme gets it). */
export const StageWatchingPill: React.FC<{ phone?: boolean }> = ({ phone }) => (
  <WatchingCount
    className="absolute left-2 bottom-2 z-[70] pointer-events-none select-none px-2 py-1 rounded-card-sm border border-line bg-bg/70 text-muted"
    style={phone ? { left: 'calc(0.5rem + env(safe-area-inset-left, 0px))', bottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))', fontSize: 10 } : undefined}
  />
);
