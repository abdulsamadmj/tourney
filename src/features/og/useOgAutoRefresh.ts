/**
 * Triggers of the link preview auto-refresh (refresh.ts). Organisers only: the public never draws
 * or uploads anything.
 *
 * useOgAutoRefresh (AdminLayout: every admin page and the auction console):
 *   - entering the admin pages, and each admin page visited (at most one check a minute);
 *   - right after the name, logo, date, venue, theme or visibility change (the tournament context
 *     updates after those saves);
 *   - on the auction console, whenever the auction's status changes (live, completed: the wrapped
 *     and replay cards), from the realtime channel the console already holds.
 * useOgDashboardRefresh (DashboardPage): the public tournaments the organiser runs, at most one
 * check per tournament per 10 minutes.
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useTournament } from '@/features/tournament/TournamentContext';
import { tournamentThemeOf } from '@/lib/tournament/theme';
import type { TournamentSummary } from '@/types/tenancy';
import { ogUploadsAvailable, requestOgRefresh } from './refresh';

const NAV_INTERVAL_MS = 60_000;
const DASHBOARD_INTERVAL_MS = 10 * 60_000;
const DASHBOARD_MAX = 6;

export function useOgAutoRefresh(): void {
  const { tournament: t, settings, slug, isManager } = useTournament();
  const location = useLocation();
  const enabled = ogUploadsAvailable && isManager;
  const changeKey = JSON.stringify([t.name, t.logo_url, t.tournament_date, t.venue_name, t.venue_address, t.is_public, tournamentThemeOf(settings)]);
  const firstChange = useRef(true);

  // Something a card shows changed (or the first visit): check soon.
  useEffect(() => {
    if (!enabled) return;
    requestOgRefresh(slug, { delayMs: firstChange.current ? 3000 : 1500 });
    firstChange.current = false;
  }, [enabled, slug, changeKey]);

  // Another admin page: teams, players or the auction may have moved.
  useEffect(() => {
    if (!enabled) return;
    requestOgRefresh(slug, { delayMs: 3000, minCheckIntervalMs: NAV_INTERVAL_MS });
  }, [enabled, slug, location.pathname]);

  // Auction console: status changes (started, completed).
  const onConsole = /\/admin\/auction\/?$/.test(location.pathname);
  useEffect(() => {
    if (!enabled || !onConsole) return;
    let last: string | null = null;
    let alive = true;
    const read = () =>
      dataService
        .getAuctionSession(t.id)
        .then(a => {
          if (!alive) return;
          const status = a ? `${a.status}:${a.phase === 'done' ? 'done' : ''}` : 'none';
          if (last !== null && status !== last) requestOgRefresh(slug, { delayMs: 4000 });
          last = status;
        })
        .catch(() => undefined);
    void read();
    const unsubscribe = dataService.subscribeAuction(t.id, () => void read());
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [enabled, onConsole, slug, t.id]);
}

export function useOgDashboardRefresh(list: TournamentSummary[] | null): void {
  const key = (list ?? [])
    .filter(t => t.is_public && (t.role === 'owner' || t.role === 'admin'))
    .slice(0, DASHBOARD_MAX)
    .map(t => t.slug)
    .join(',');
  useEffect(() => {
    if (!ogUploadsAvailable || !key) return;
    for (const slug of key.split(',')) requestOgRefresh(slug, { delayMs: 5000, minCheckIntervalMs: DASHBOARD_INTERVAL_MS });
  }, [key]);
}
