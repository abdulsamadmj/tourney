import React, { useEffect, useState } from 'react';
import { awardsOf } from '@/lib/tournament/awards';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LogIn, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { ThemeSwitcher, useCanPickTheme } from '@/theme/ThemeSwitcher';
import { useOptionalTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { useTournamentState } from './useTournamentState';
import { featuresOf, wordsOf } from '@/lib/sport/sport';

export const PUBLIC_LINKS = [
  { label: 'Overview', path: '/' },
  { label: 'Live', path: '/live' },
  { label: 'Fixtures', path: '/fixtures' },
  { label: 'Standings', path: '/standings' },
  { label: 'Teams', path: '/teams' },
  { label: 'Stats', path: '/stats' },
] as const;

/**
 * The public links of a tournament: badminton (knockout only, categories) has its draws instead of
 * the standings, and entries instead of teams.
 */
export function publicLinks(t: { sport?: string | null } | null | undefined): readonly { label: string; path: string }[] {
  if (!featuresOf(t).categories) return PUBLIC_LINKS;
  return [
    { label: 'Overview', path: '/' },
    { label: 'Live', path: '/live' },
    { label: 'Fixtures', path: '/fixtures' },
    { label: 'Draws', path: '/draws' },
    { label: wordsOf(t).teams, path: '/teams' },
    { label: 'Stats', path: '/stats' },
  ];
}

/** Links to the current tournament's home inside /t/:slug, else to the platform landing page. */
export const Wordmark: React.FC<{ className?: string }> = ({ className = '' }) => {
  const t = useOptionalTournament();
  return (
    <Link to={t ? t.path() : '/'} className={`tf-wordmark ${className}`} aria-label="Tourney home">
      <span>Tourney</span>
    </Link>
  );
};

/** Public top nav (`tf-nav`, 56px): wordmark, six links ("Live" = the tournament dashboard, NOW while the auction runs), theme picker (tournament admins only), auth. */
export const Navbar: React.FC = () => {
  const { profile, isOrganiser, signOut, player } = useAuth();
  const tournament = useOptionalTournament();
  const path = useTournamentPath();
  const location = useLocation();
  const { auctionStatus } = useTournamentState();
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const auctionLive = auctionStatus === 'active';
  const canPickTheme = useCanPickTheme();

  useEffect(() => setOpen(false), [location.pathname]);

  const isActive = (sub: string) => {
    const to = path(sub);
    return sub === '/' ? location.pathname.replace(/\/+$/, '') === to : location.pathname.startsWith(to);
  };

  // Outside /t/:slug (landing, dashboard, login) the navbar has no tournament links.
  // Once the season is over and its awards are published, they get a link of their own.
  const links = tournament
    ? [...publicLinks(tournament.tournament), ...(awardsOf(tournament.settings).published ? [{ label: 'Awards', path: '/awards' }] : [])]
    : [];
  const role = tournament?.viewer.role ?? null;
  const portal = tournament
    ? tournament.isManager
      ? { to: path('/admin'), label: 'Admin' }
      : role === 'captain'
        ? { to: path('/captain'), label: 'Captain' }
        : player && player.tournament.id === tournament.tournament.id
          ? { to: path('/me'), label: 'My page' }
          : tournament.viewer.referee
            ? { to: path('/referee'), label: 'Referee' }
            : isOrganiser
          ? { to: '/dashboard', label: 'Dashboard' }
          : null
    : isOrganiser
      ? { to: '/dashboard', label: 'Dashboard' }
      : null;

  const authControl = (
    <div className="flex items-center gap-2">
      {portal && (
        <Link to={portal.to} className="tf-btn tf-btn-sm">
          {portal.label}
        </Link>
      )}
      {!profile && !player ? (
        <Link to="/login" className="tf-btn tf-btn-sm tf-btn-quiet">
          <LogIn />
          Sign in
        </Link>
      ) : (
        <button type="button" onClick={() => signOut()} className="tf-btn tf-btn-sm tf-btn-quiet !px-2" title="Sign out" aria-label="Sign out">
          <LogOut />
        </button>
      )}
    </div>
  );

  return (
    <header className="tf-nav">
      <div className="tf-container h-full flex items-center gap-6">
        <Wordmark />

        <nav className="hidden lg:flex items-center gap-1" aria-label="Main">
          {links.map(link => (
            <Link
              key={link.path}
              to={path(link.path)}
              className="tf-nav-link"
              aria-current={isActive(link.path) ? 'page' : undefined}
            >
              {link.label}
              {link.path === '/live' && auctionLive && <span className="tf-live">Now</span>}
            </Link>
          ))}
        </nav>

        <div className="ml-auto hidden lg:flex items-center gap-3">
          {canPickTheme && (
            <>
              <ThemeSwitcher className="tf-theme-slot" />
              <span className="w-px h-5 bg-line" aria-hidden />
            </>
          )}
          {authControl}
        </div>

        <div className="ml-auto flex lg:hidden items-center gap-3">
          {tournament && auctionLive && (
            <Link to={path('/live')} className="tf-live" aria-label="The auction is live now">
              Live
            </Link>
          )}
          <button
            type="button"
            className="tf-btn tf-btn-sm tf-btn-quiet !px-2"
            aria-expanded={open}
            aria-controls="tf-mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(o => !o)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            id="tf-mobile-nav"
            className="lg:hidden absolute left-0 right-0 top-full bg-bg border-b border-line"
            initial={{ opacity: 0, y: reduce ? 0 : -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -6, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <nav className="tf-container py-3 flex flex-col" aria-label="Main">
              {links.map(link => (
                <Link
                  key={link.path}
                  to={path(link.path)}
                  className="tf-nav-link !h-11 !text-[14px] justify-between"
                  aria-current={isActive(link.path) ? 'page' : undefined}
                >
                  {link.label}
                  {link.path === '/live' && auctionLive && <span className="tf-live">Now</span>}
                </Link>
              ))}
            </nav>
            <div className="tf-container pb-4 pt-3 border-t border-line flex items-center justify-between gap-3">
              {canPickTheme ? <ThemeSwitcher className="tf-theme-slot" placement="up" /> : <span />}
              {authControl}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
};
