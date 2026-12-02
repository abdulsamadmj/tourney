// WP5: implement the switcher menu (docs/design/MULTI_TENANT.md section 4.4, "Switcher").
import React from 'react';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';

export interface TournamentSwitcherProps {
  className?: string;
}

/**
 * Current tournament name; for managers a menu of their memberships, "All tournaments" and
 * "New tournament". Placeholder: the plain label.
 */
export const TournamentSwitcher: React.FC<TournamentSwitcherProps> = ({ className = '' }) => {
  const t = useOptionalTournament();
  if (!t) return null;
  return (
    <span className={className} data-testid="tournament-switcher">
      {t.tournament.name}
    </span>
  );
};

export default TournamentSwitcher;
