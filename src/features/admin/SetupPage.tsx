import { BadmintonSetupPage } from '@/features/badminton/BadmintonAdmin';
import { featuresOf } from '@/lib/sport/sport';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, FileUp } from 'lucide-react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import { Button, buttonClass } from '@/components/ui/Button';
import { Tag } from '@/components/ui/Badge';
import { Stagger, Reveal } from '@/components/ui/Reveal';
import { CsvImportDialog, type ImportKind } from '@/features/admin/import/CsvImportDialog';
import { useTournament } from '@/features/tournament/TournamentContext';
import type { Auction } from '@/types/database.types';
import { teamHasCaptain } from '@/lib/teamCaptain';

interface Counts {
  teams: number;
  teamsWithCaptain: number;
  players: number;
  auction: Auction['status'] | null;
}

type StepId = 'settings' | 'teams' | 'players' | 'captains' | 'auction';

interface RowProps {
  id: StepId;
  index: number;
  title: string;
  state: string;
  done: boolean;
  skipped: boolean;
  onSkip?: () => void;
  children: React.ReactNode;
}

const Row: React.FC<RowProps> = ({ id, index, title, state, done, skipped, onSkip, children }) => (
  <Reveal as="li">
    <div
      data-testid={`setup-${id}`}
      data-done={done ? 'true' : 'false'}
      className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4"
    >
      <div className="flex items-start gap-3.5 min-w-0 flex-1">
        <span
          aria-hidden
          className={`mt-0.5 inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-full border text-xs font-mono font-bold ${
            done ? 'bg-good text-bg border-transparent' : 'border-line text-muted'
          }`}
        >
          {done ? <Check className="w-4 h-4" strokeWidth={3} /> : index}
        </span>
        <div className="min-w-0">
          <h2 className="font-display font-bold text-ink flex flex-wrap items-center gap-2">
            {title}
            {done && <Tag tone="good">Done</Tag>}
            {skipped && !done && <Tag tone="muted">Skipped</Tag>}
          </h2>
          <p className="text-xs text-muted mt-0.5">{state}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end pl-[42px] sm:pl-0">
        {children}
        {onSkip && !done && !skipped && (
          <button type="button" onClick={onSkip} className="tf-btn tf-btn-quiet tf-btn-sm" data-testid={`setup-${id}-skip`}>
            Skip
          </button>
        )}
      </div>
    </div>
  </Reveal>
);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Admin -> Setup: what a new tournament still needs before the auction, one row per step. */
/** SetupPage of a football tournament (badminton: BadmintonSetupPage). */
const FootballSetupPage: React.FC = () => {
  const { error } = useToast();
  const { tournament, settings, path } = useTournament();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [importing, setImporting] = useState<ImportKind | null>(null);
  // The dialog keeps its kind while it closes, so a players result is never shown as teams.
  const [lastImport, setLastImport] = useState<ImportKind>('teams');
  if (importing && importing !== lastImport) setLastImport(importing);
  const skipKey = `tf_setup_skip:${tournament.id}`;
  const [skipped, setSkipped] = useState<StepId[]>(() => {
    try {
      const raw = localStorage.getItem(skipKey);
      return raw ? (JSON.parse(raw) as StepId[]) : [];
    } catch {
      return [];
    }
  });

  const load = useCallback(async () => {
    try {
      const [teams, players, auction] = await Promise.all([
        dataService.getTeams(tournament.id),
        dataService.getPlayers(tournament.id),
        dataService.getAuctionSession(tournament.id).catch(() => null),
      ]);
      setCounts({
        teams: teams.length,
        teamsWithCaptain: teams.filter((t) => teamHasCaptain(t)).length,
        players: players.length,
        auction: auction?.status ?? null,
      });
    } catch (e) {
      error('Failed to load setup', e instanceof Error ? e.message : String(e));
    }
  }, [tournament.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void load();
  }, [load]);

  const skip = (id: StepId) => {
    const next = [...skipped, id];
    setSkipped(next);
    try {
      localStorage.setItem(skipKey, JSON.stringify(next));
    } catch {
      /* private window: the skip lasts until the page closes */
    }
  };

  if (!counts) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3" data-testid="setup-page">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading setup...</p>
      </div>
    );
  }

  const teamsDone = counts.teams > 0;
  const playersDone = counts.players > 0;
  const captainsDone = teamsDone && counts.teamsWithCaptain >= counts.teams;
  const auctionDone = counts.auction !== null && counts.auction !== 'pending';
  const ready = teamsDone && playersDone;
  const sk = (id: StepId) => skipped.includes(id);

  return (
    <div className="space-y-5 max-w-3xl" data-testid="setup-page">
      <div>
        <h1 className="tf-page-title max-sm:!whitespace-normal">Set up {tournament.name}</h1>
        <p className="text-xs sm:text-sm text-muted mt-1.5">
          {ready
            ? 'Teams and players are in. Invite captains, then open the auction room.'
            : 'Five short steps. Teams and players are all you need to start; the rest can wait.'}
        </p>
      </div>

      <Stagger>
        <ol className="tf-panel divide-y divide-line list-none">
          <Row
            id="settings"
            index={1}
            title="Rules"
            done
            skipped={false}
            state={`${settings.token_budget_per_team} tokens per team, squads of ${settings.min_squad_size} to ${settings.max_squad_size}, up to ${settings.max_teams} teams.`}
          >
            <Link to={path('/admin/settings')} className={buttonClass('secondary', 'sm')} data-testid="setup-settings-link">
              Review rules
            </Link>
          </Row>

          <Row
            id="teams"
            index={2}
            title="Teams"
            done={teamsDone}
            skipped={sk('teams')}
            onSkip={() => skip('teams')}
            state={teamsDone ? `${plural(counts.teams, 'team')} added.` : 'No teams yet. Import a CSV or add them one by one.'}
          >
            <Button variant={teamsDone ? 'secondary' : 'primary'} size="sm" onClick={() => setImporting('teams')} data-testid="setup-teams-import">
              <FileUp className="w-3.5 h-3.5" />
              Import CSV
            </Button>
            <Link to={path('/admin/teams')} className={buttonClass('quiet', 'sm')} data-testid="setup-teams-link">
              Add by hand
            </Link>
          </Row>

          <Row
            id="players"
            index={3}
            title="Players"
            done={playersDone}
            skipped={sk('players')}
            onSkip={() => skip('players')}
            state={playersDone ? `${plural(counts.players, 'player')} added.` : 'No players yet. Import a CSV or add them one by one.'}
          >
            <Button variant={playersDone || !teamsDone ? 'secondary' : 'primary'} size="sm" onClick={() => setImporting('players')} data-testid="setup-players-import">
              <FileUp className="w-3.5 h-3.5" />
              Import CSV
            </Button>
            <Link to={path('/admin/players')} className={buttonClass('quiet', 'sm')} data-testid="setup-players-link">
              Add by hand
            </Link>
          </Row>

          <Row
            id="captains"
            index={4}
            title="Captain invites"
            done={captainsDone}
            skipped={sk('captains')}
            onSkip={() => skip('captains')}
            state={
              !teamsDone
                ? 'Add teams first, then give each captain a private link.'
                : captainsDone
                  ? 'Every team has a captain.'
                  : `${counts.teamsWithCaptain} of ${plural(counts.teams, 'team')} have a captain.`
            }
          >
            <Link to={path('/admin/captains')} className={buttonClass(ready && !captainsDone ? 'primary' : 'secondary', 'sm')} data-testid="setup-captains-link">
              Invite captains
            </Link>
          </Row>

          <Row
            id="auction"
            index={5}
            title="Start the auction"
            done={auctionDone}
            skipped={false}
            state={auctionDone ? 'The auction has started.' : ready ? 'Everything needed is in place.' : 'Needs teams and players first.'}
          >
            <Link to={path('/admin/auction')} className={buttonClass(ready && captainsDone ? 'primary' : 'secondary', 'sm')} data-testid="setup-auction-link">
              Open auction room
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </Row>
        </ol>
      </Stagger>

      <CsvImportDialog
        kind={importing ?? lastImport}
        isOpen={importing !== null}
        onClose={() => setImporting(null)}
        onImported={() => void load()}
      />
    </div>
  );
};


/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const SetupPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonSetupPage /> : <FootballSetupPage />;
};

export default SetupPage;
