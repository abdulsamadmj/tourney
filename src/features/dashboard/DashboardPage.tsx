import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Copy, Plus, UserRound } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { errorMessage, formatDay, isNotAvailable } from '@/features/authentication/AuthParts';
import { Button, buttonClass } from '@/components/ui/Button';
import { LiveIndicator, Tag, type TagTone } from '@/components/ui/Badge';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { PageLoader } from '@/components/ui/Loader';
import { useToast } from '@/components/ui/Toast';
import { dataService } from '@/lib/supabase/dataService';
import { tPath } from '@/lib/tournament/paths';
import type { TournamentStatus } from '@/types/database.types';
import type { Membership, TournamentSummary } from '@/types/tenancy';
import { DuplicateTournamentDialog } from './DuplicateTournamentDialog';
import { useOgDashboardRefresh } from '@/features/og/useOgAutoRefresh';

const STATUS: Record<TournamentStatus, { label: string; tone: TagTone }> = {
  draft: { label: 'Draft', tone: 'muted' },
  registration: { label: 'Setting up', tone: 'muted' },
  auction: { label: 'Auction', tone: 'accent' },
  ready: { label: 'Ready', tone: 'good' },
  in_progress: { label: 'In play', tone: 'accent' },
  completed: { label: 'Finished', tone: 'ink' },
};

/** A summary built from a session membership, when the list request fails. */
function fromMembership(m: Membership): TournamentSummary & { partial: true } {
  return { ...m, is_public: true, team_count: 0, player_count: 0, auction_status: null, created_at: '', partial: true };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const TournamentCard: React.FC<{ t: TournamentSummary & { partial?: true } }> = ({ t }) => {
  const status = STATUS[t.status] ?? STATUS.draft;
  const day = formatDay(t.tournament_date);
  const live = t.auction_status === 'active';
  const [duplicating, setDuplicating] = useState(false);
  return (
    <article
      className="tf-panel h-full flex flex-col p-5 sm:p-6"
      data-testid="tournament-card"
      data-slug={t.slug}
      aria-labelledby={`t-${t.tournament_id}`}
    >
      <div className="flex items-center justify-between gap-3">
        <Tag tone={t.role === 'owner' ? 'ink' : 'muted'} plain>
          {t.role === 'owner' ? 'Owner' : 'Co-admin'}
        </Tag>
        {live ? <LiveIndicator label="Auction live" /> : <Tag tone={status.tone}>{status.label}</Tag>}
      </div>

      <h2 id={`t-${t.tournament_id}`} className="tf-display text-[26px] sm:text-[30px] mt-5 [overflow-wrap:anywhere]">
        {t.name}
      </h2>
      <p className="mt-2 text-sm text-muted">
        {[day ?? 'No date yet', t.partial ? null : t.is_public ? 'Public' : 'Private'].filter(Boolean).join(' · ')}
      </p>
      {!t.partial && (
        <p className="mt-1 text-sm text-muted tabular-nums">
          {plural(t.team_count, 'team')} · {plural(t.player_count, 'player')}
        </p>
      )}

      <div className="mt-auto pt-6 flex flex-wrap items-center gap-2">
        <Link to={tPath(t.slug, '/admin')} className={buttonClass('primary', 'sm')} aria-label={`Open ${t.name}`}>
          Open <ArrowRight />
        </Link>
        <Link to={tPath(t.slug)} className={buttonClass('quiet', 'sm')} aria-label={`Public page of ${t.name}`}>
          Public page
        </Link>
        <Link to={tPath(t.slug, '/auction')} className={buttonClass('quiet', 'sm')} aria-label={`Auction screen of ${t.name}`}>
          Auction
        </Link>
        {(t.sold_count ?? 0) > 0 && (
          <Link to={tPath(t.slug, '/wrapped')} className={buttonClass('quiet', 'sm')} aria-label={`Auction Wrapped of ${t.name}`} data-wrapped-link="">
            Wrapped
          </Link>
        )}
        {(t.sold_count ?? 0) > 0 && t.auction_status === 'completed' && (
          <Link to={tPath(t.slug, '/replay')} className={buttonClass('quiet', 'sm')} aria-label={`Auction replay of ${t.name}`} data-replay-link="">
            Replay
          </Link>
        )}
        {t.role === 'owner' && (
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => setDuplicating(true)}
            aria-label={`Duplicate ${t.name}`}
            data-testid="tournament-duplicate"
          >
            <Copy /> Duplicate
          </Button>
        )}
      </div>
      {t.role === 'owner' && (
        <DuplicateTournamentDialog isOpen={duplicating} onClose={() => setDuplicating(false)} tournament={{ id: t.tournament_id, name: t.name }} />
      )}
    </article>
  );
};

/** "New tournament" tile: a dashed card, or the reason it is off at the cap. */
const NewTile: React.FC<{ atCap: boolean; cap: number }> = ({ atCap, cap }) =>
  atCap ? (
    <div
      className="h-full min-h-[200px] rounded-card border border-dashed border-line flex flex-col justify-center gap-2 p-6 text-muted"
      data-testid="dashboard-new"
      aria-disabled="true"
    >
      <span className="tf-label">New tournament</span>
      <p className="text-sm leading-relaxed">
        You own {cap} tournaments, the most one account can have. Delete one in its settings to make room.
      </p>
    </div>
  ) : (
    <Link
      to="/new"
      className="group h-full min-h-[200px] rounded-card border border-dashed border-line flex flex-col items-center justify-center gap-3 p-6 text-muted hover:text-ink hover:border-ink transition-colors"
      data-testid="dashboard-new"
    >
      <span className="w-12 h-12 rounded-full border border-current flex items-center justify-center">
        <Plus className="w-5 h-5" aria-hidden />
      </span>
      <span className="tf-label !text-current">New tournament</span>
    </Link>
  );

/**
 * `/dashboard`: the organiser's tournaments (docs/design/MULTI_TENANT.md section 4.4, "Dashboard").
 * One card per tournament, a "New tournament" tile (off at the cap), one CTA when empty.
 */
export const DashboardPage: React.FC = () => {
  const { memberships, config, profile } = useAuth();
  const toast = useToast();
  const [list, setList] = useState<Array<TournamentSummary & { partial?: true }> | null>(null);
  // The session's memberships change after create / join / delete (refresh()): reload then.
  const membershipKey = memberships.map(m => `${m.tournament_id}:${m.role}`).join(',');

  useEffect(() => {
    let alive = true;
    dataService
      .listMyTournaments()
      .then(rows => alive && setList(rows))
      .catch((e: unknown) => {
        if (!alive) return;
        // Still show what the session knows, without counts.
        setList(memberships.map(fromMembership));
        if (isNotAvailable(e)) toast.info(errorMessage(e));
        else toast.error('Could not load your tournaments', errorMessage(e));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membershipKey]);

  // Link preview images of the public tournaments listed here, refreshed in the background when stale.
  useOgDashboardRefresh(list ? list.filter(t => !t.partial) : null);

  const cap = config.limits.tournaments_per_account;
  const owned = (list ?? memberships).filter(t => t.role === 'owner').length;
  const atCap = owned >= cap;

  return (
    <div data-testid="dashboard-page" className="flex flex-col gap-6 sm:gap-8 lg:pt-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-5 border-b border-line">
        <div className="min-w-0">
          <p className="tf-label mb-3">{profile?.display_name ? `Hi, ${profile.display_name}` : 'Dashboard'}</p>
          <h1 className="tf-display text-[40px] sm:text-[56px]">My tournaments</h1>
          <p className="mt-3 text-sm text-muted tabular-nums" data-testid="dashboard-count">
            {owned} of {cap} tournaments you can own
          </p>
        </div>
        <Link to="/account" className={`${buttonClass('quiet', 'sm')} self-start sm:self-auto`}>
          <UserRound /> Account
        </Link>
      </header>

      {list === null ? (
        <PageLoader label="Loading tournaments" />
      ) : list.length === 0 ? (
        <div className="py-10 sm:py-16 flex flex-col items-start gap-5 max-w-lg" data-testid="dashboard-empty">
          <h2 className="tf-display text-[32px] sm:text-[40px]">No tournaments yet</h2>
          <p className="text-sm sm:text-base text-muted leading-relaxed">
            Name it, pick a link, set the auction rules. Teams, players and captains come next.
          </p>
          <Link to="/new" className={buttonClass('primary', 'lg')} data-testid="dashboard-new">
            <Plus /> Create your first tournament
          </Link>
        </div>
      ) : (
        <Stagger className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5" as="ul">
          {list.map(t => (
            <Reveal key={t.tournament_id} as="li">
              <TournamentCard t={t} />
            </Reveal>
          ))}
          <Reveal as="li">
            <NewTile atCap={atCap} cap={cap} />
          </Reveal>
        </Stagger>
      )}
    </div>
  );
};

export default DashboardPage;
