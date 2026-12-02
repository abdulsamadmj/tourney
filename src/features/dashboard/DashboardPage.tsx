// WP4: replace this placeholder with the dashboard (docs/design/MULTI_TENANT.md section 4.4, "Dashboard").
import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/features/authentication/AuthContext';
import { tPath } from '@/lib/tournament/paths';

/** `/dashboard`: the organiser's tournaments. Placeholder: a plain list of memberships. */
export const DashboardPage: React.FC = () => {
  const { memberships } = useAuth();
  return (
    <div className="space-y-4" data-testid="dashboard-page">
      <h1 className="tf-display text-2xl">My tournaments</h1>
      <ul className="space-y-2">
        {memberships.map(m => (
          <li key={m.tournament_id} data-testid="tournament-card" data-slug={m.slug}>
            <Link to={tPath(m.slug, '/admin')} className="underline">
              {m.name}
            </Link>{' '}
            <span className="tf-label">{m.role === 'owner' ? 'Owner' : 'Co-admin'}</span>
          </li>
        ))}
      </ul>
      <Link to="/new" className="underline" data-testid="dashboard-new">
        New tournament
      </Link>
    </div>
  );
};

export default DashboardPage;
