import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { buttonClass } from '@/components/ui/Button';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { LiveIndicator, Tag } from '@/components/ui/Badge';
import { useAuth } from '@/features/authentication/AuthContext';
import { formatDay } from '@/features/authentication/AuthParts';
import { dataService } from '@/lib/supabase/dataService';
import { tPath } from '@/lib/tournament/paths';
import type { Tournament } from '@/types/database.types';

const STEPS = ['Import players', 'Auction them live', 'Play it out'] as const;

/** The default tournament as a card. Loads its name and date; falls back to a plain link. */
const FeaturedTournament: React.FC<{ slug: string }> = ({ slug }) => {
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let alive = true;
    dataService
      .getTournament(slug)
      .then(({ tournament: t }) => {
        if (!alive) return;
        setTournament(t);
        dataService
          .getAuctionSession(t.id)
          .then(a => alive && setLive(a?.status === 'active'))
          .catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [slug]);

  const name = tournament?.name ?? 'Open the tournament';
  const meta = [tournament?.venue_name, formatDay(tournament?.tournament_date)].filter(Boolean).join(' · ');

  return (
    <Link
      to={tPath(slug)}
      className="group tf-panel block p-5 sm:p-7 transition-colors hover:bg-surface-2 focus-visible:outline-2"
      style={{ '--tf-slab': 'var(--accent)', '--tf-panel-slab': '4px' } as React.CSSProperties}
      data-testid="landing-tournament"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="tf-label">On Tourney now</span>
        {live ? <LiveIndicator label="Auction live" /> : tournament && <Tag tone="muted">{tournament.is_public ? 'Public' : 'Private'}</Tag>}
      </div>
      <div className="mt-6 sm:mt-10 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="tf-display text-[30px] sm:text-[40px] [overflow-wrap:anywhere]">{name}</h2>
          {meta && <p className="mt-2 text-sm text-muted truncate">{meta}</p>}
        </div>
        <span
          className="shrink-0 w-11 h-11 rounded-full border border-line flex items-center justify-center text-ink transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          aria-hidden
        >
          <ArrowUpRight className="w-5 h-5" />
        </span>
      </div>
    </Link>
  );
};

/**
 * `/`: platform landing (docs/design/MULTI_TENANT.md section 4.4, "Landing"). A headline, one
 * line of copy, "Create a tournament" and "Sign in", and a card for the default tournament.
 */
export const LandingPage: React.FC = () => {
  const { profile, role, config, captainTournament } = useAuth();
  const signedIn = Boolean(profile);
  const slug = config.default_tournament_slug;

  let primary: React.ReactNode = null;
  if (role === 'captain') {
    if (captainTournament) {
      primary = (
        <Link to={tPath(captainTournament.slug, '/captain')} className={buttonClass('primary', 'lg')}>
          Open my team <ArrowRight />
        </Link>
      );
    }
  } else if (signedIn) {
    primary = (
      <Link to="/dashboard" className={buttonClass('primary', 'lg')} data-testid="landing-create">
        My tournaments <ArrowRight />
      </Link>
    );
  } else if (config.signup !== 'closed') {
    primary = (
      <Link to="/signup" className={buttonClass('primary', 'lg')} data-testid="landing-create">
        Create a tournament <ArrowRight />
      </Link>
    );
  }

  return (
    <div data-testid="landing-page">
      <Stagger
        className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-end pt-2 sm:pt-8 lg:pt-20 lg:pb-10"
        as="section"
      >
        <div className="lg:col-span-7">
          <Reveal>
            <p className="tf-label mb-4 sm:mb-6">Tourney · football tournaments</p>
          </Reveal>
          <Reveal>
            <h1 className="tf-display text-[52px] sm:text-[88px] lg:text-[112px]">
              Draft night
              <br />
              to final
              <br />
              whistle
            </h1>
          </Reveal>
          <Reveal>
            <p className="mt-5 sm:mt-7 max-w-lg text-base sm:text-lg text-muted leading-relaxed">
              Set up your teams, auction the players live to your captains, then run fixtures and standings in one place.
            </p>
          </Reveal>
          <Reveal>
            <div className="mt-6 sm:mt-8 flex flex-wrap items-center gap-2 sm:gap-3">
              {primary}
              {!signedIn && (
                <Link to="/login" className={buttonClass(primary ? 'secondary' : 'primary', 'lg')}>
                  Sign in
                </Link>
              )}
            </div>
          </Reveal>
        </div>

        <div className="lg:col-span-5 flex flex-col gap-4 sm:gap-6">
          <Reveal>
            <ol className="flex flex-wrap gap-x-5 gap-y-2" aria-label="How it works">
              {STEPS.map((step, i) => (
                <li key={step} className="tf-label flex items-center gap-2">
                  <span className="text-accent tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                  <span className="text-ink">{step}</span>
                </li>
              ))}
            </ol>
          </Reveal>
          {slug && (
            <Reveal>
              <FeaturedTournament slug={slug} />
            </Reveal>
          )}
        </div>
      </Stagger>
    </div>
  );
};

export default LandingPage;
