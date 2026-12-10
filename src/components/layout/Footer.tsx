import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import { featuresOf } from '@/lib/sport/sport';
import { badmintonSettings } from '@/lib/sport/badminton';

/** Public footer: wordmark, tournament, venue, date, and the legal links. */
export const Footer: React.FC = () => {
  const path = useTournamentPath();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);

  useEffect(() => {
    let alive = true;
    dataService
      .getTournament()
      .then(({ tournament: t, settings: s }) => {
        if (!alive) return;
        setTournament(t);
        setSettings(s);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  return (
    <footer className="mt-auto border-t border-line">
      <div className="tf-container py-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link to={path()} className="tf-wordmark !text-[15px]">
          <span>Tourney</span>
        </Link>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 tf-label !text-[10.5px]">
          {tournament && <span className="text-ink">{tournament.name}</span>}
          {tournament && <span>{tournament.venue_name}</span>}
          {tournament && (
            <span className="tabular-nums">
              {new Date(`${tournament.tournament_date}T00:00:00`).toLocaleDateString([], {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </span>
          )}
          {tournament && featuresOf(tournament).categories ? (
            <span>
              Badminton · {badmintonSettings(settings?.extra_settings).courts.length} courts
            </span>
          ) : (
            <span>Sevens · single turf</span>
          )}
          <nav aria-label="Legal" className="flex items-center gap-x-5">
            <Link to="/privacy" className="transition-colors hover:text-ink focus-visible:text-ink" data-testid="footer-privacy">
              Privacy
            </Link>
            <Link to="/terms" className="transition-colors hover:text-ink focus-visible:text-ink" data-testid="footer-terms">
              Terms
            </Link>
          </nav>
        </div>
      </div>
    </footer>
  );
};
