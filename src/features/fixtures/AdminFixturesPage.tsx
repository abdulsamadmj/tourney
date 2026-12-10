import { BadmintonAdminFixturesPage } from '@/features/badminton/BadmintonAdminFixtures';
import { featuresOf } from '@/lib/sport/sport';
import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Team, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Pencil, Plus, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { FixtureList } from '@/features/tournament/bracket/FixtureList';
import { codeTitle, formatSummary, resolveFormat, sideName, type FormatMatch } from '@/features/tournament/bracket/labels';
import { fromLocalInput, toLocalInput, updateMatchSchedule } from '@/features/tournament/admin/matchSchedule';
import { LineupLink } from '@/features/matchday/lineup/LineupLink';
import { FixturesExport } from './FixturesExport';

/** Pitch names of the format (default "Turf n"). */
function pitchNames(pitches: number, names?: string[]): string[] {
  return Array.from({ length: Math.max(1, pitches) }, (_, i) => names?.[i]?.trim() || `Turf ${i + 1}`);
}

/** Edit one match's kick-off time and pitch (badminton: start time and court). */
export const EditKickoffDialog: React.FC<{
  match: FormatMatch | null;
  pitches: string[];
  onClose: () => void;
  onSaved: () => void;
  words?: { time: string; venue: string };
}> = ({ match, pitches, onClose, onSaved, words = { time: 'Kick-off', venue: 'Pitch' } }) => {
  const [when, setWhen] = useState('');
  const [venue, setVenue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (match) {
      setWhen(toLocalInput(match.scheduled_at));
      setVenue(match.venue || pitches[0]);
      setProblem(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match?.id]);
  const save = async () => {
    if (!match) return;
    try {
      setBusy(true);
      setProblem(null);
      await updateMatchSchedule(match.id, { scheduled_at: fromLocalInput(when), venue: venue.trim() || pitches[0] });
      onSaved();
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const title = match ? codeTitle(match.code) ?? `Match ${match.match_number}` : 'Match';
  return (
    <Modal isOpen={!!match} onClose={onClose} title={`${words.time} · ${match?.code && !codeTitle(match.code) ? match.code : title}`} maxWidth="sm">
      <div className="space-y-3 text-sm">
        {match && (
          <p className="text-muted">
            {sideName(match, 'home')} v {sideName(match, 'away')}
          </p>
        )}
        <label className="block">
          <span className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">{words.time}</span>
          <input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} className="tf-input w-full font-mono" data-testid="kickoff-input" />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">{words.venue}</span>
          <input list="pitch-names" value={venue} onChange={e => setVenue(e.target.value)} className="tf-input w-full" data-testid="venue-input" />
          <datalist id="pitch-names">
            {pitches.map(p => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
        {problem && (
          <p className="text-xs text-bad" role="alert">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} isLoading={busy} data-testid="kickoff-save">
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/** AdminFixturesPage of a football tournament (badminton: BadmintonAdminFixturesPage). */
const FootballAdminFixturesPage: React.FC = () => {
  const { tournament: ctxTournament, settings: ctxSettings, path } = useTournament();
  const live = useTournamentLive(ctxTournament.id);
  const format = resolveFormat(live, ctxSettings);
  const pitches = pitchNames(format.schedule.pitches, format.schedule.pitchNames);
  const { success, error } = useToast();
  const [matches, setMatches] = useState<FormatMatch[]>([]);
  const [editing, setEditing] = useState<FormatMatch | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);

  // Manual fixture modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [homeTeamId, setHomeTeamId] = useState('');
  const [awayTeamId, setAwayTeamId] = useState('');
  const [stage, setStage] = useState<'group' | 'quarter_final' | 'semi_final' | 'third_place' | 'final'>('group');
  const [scheduledAt, setScheduledAt] = useState('');
  const [venue, setVenue] = useState('Turf 1');
  const [isKnockout, setIsKnockout] = useState(false);

  const loadData = async () => {
    try {
      const { tournament, settings: s } = await dataService.getTournament();
      setSettings(s);
      const [matchesData, teamsData] = await Promise.all([
        dataService.getMatches(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      setMatches(matchesData as FormatMatch[]);
      setTeams(teamsData);
    } catch (err: any) {
      error('Failed to load fixtures', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleGenerateFixtures = async () => {
    if (!settings) return;
    if (teams.length < 2) {
      error('Not Enough Teams', 'Register at least 2 teams before generating fixtures.');
      return;
    }

    try {
      setIsGenerating(true);
      const startDateTime = format.schedule.start || `${ctxTournament.tournament_date || new Date().toISOString().split('T')[0]}T${(ctxTournament.start_time || '10:00').slice(0, 5)}:00`;

      await dataService.generateSequentialFixtures(
        settings.tournament_id,
        'round_robin',
        startDateTime,
        format.schedule.matchMinutes,
        format.schedule.breakMinutes,
        pitches[0]
      );

      success('Fixtures generated', 'Every team plays every other team once.');
      loadData();
    } catch (err: any) {
      error('Generation Failed', err.message);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCreateManualFixture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (homeTeamId === awayTeamId) {
      error('Invalid Match', 'Home and Away teams must be different.');
      return;
    }

    try {
      const { tournament } = await dataService.getTournament();
      await dataService.createMatch({
        tournament_id: tournament.id,
        home_team_id: homeTeamId,
        away_team_id: awayTeamId,
        stage,
        match_number: matches.length + 1,
        scheduled_at: scheduledAt || new Date().toISOString(),
        venue,
        is_knockout: isKnockout || stage !== 'group',
      });

      success('Fixture Created', 'Match added to tournament schedule.');
      setIsAddModalOpen(false);
      loadData();
    } catch (err: any) {
      error('Failed to create fixture', err.message);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Scheduler...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header row: title and the actions */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">Fixtures</h1>
          <p className="text-xs sm:text-sm text-muted mt-1" data-testid="fixtures-format-summary">
            {formatSummary(format, teams.length)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {format.type === 'league' && matches.length === 0 && (
            <Button variant="secondary" onClick={handleGenerateFixtures} isLoading={isGenerating} className="text-xs font-display">
              <Wand2 className="w-4 h-4" />
              Generate league fixtures
            </Button>
          )}
          <FixturesExport
            matches={matches}
            teams={teams}
            league={format.type === 'league'}
            tournament={ctxTournament}
            offset={format.schedule.utcOffsetMinutes ?? -new Date().getTimezoneOffset()}
          />
          <Button variant="quiet" onClick={() => setIsAddModalOpen(true)} className="text-xs font-display">
            <Plus className="w-4 h-4" />
            Add match
          </Button>
        </div>
      </div>

      {/* Schedule strip */}
      <div className="tf-panel grid grid-cols-2 sm:grid-cols-4 divide-x divide-line">
        {[
          [format.schedule.matchMinutes, 'min', 'Match'],
          [format.schedule.breakMinutes, 'min', 'Break'],
          [pitches.length, pitches.length === 1 ? 'pitch' : 'pitches', 'Played on'],
        ].map(([n, unit, label]) => (
          <div key={label} className="tf-stat px-5 py-3">
            <div className="font-display text-2xl font-bold text-ink tabular-nums leading-none">
              {n}
              <span className="text-xs font-mono text-muted ml-1">{unit}</span>
            </div>
            <div className="mt-1.5 text-[11px] font-display font-bold uppercase tracking-wider text-muted">{label}</div>
          </div>
        ))}
        <div className="px-5 py-3 flex flex-col justify-center gap-1.5">
          <Link to={path('/admin/matches')} className="text-ink font-bold text-xs underline decoration-accent decoration-2 underline-offset-4">
            Match scorer →
          </Link>
          <Link to={path('/admin/settings')} className="text-muted text-xs underline underline-offset-4">
            Format & schedule
          </Link>
        </div>
      </div>

      <FixtureList
        matches={matches}
        groups={live.groups}
        league={format.type === 'league'}
        aside={m => (
          <div className="flex items-center gap-1.5">
          <LineupLink match={m} sub={`/admin/matches/${m.id}/lineup`} compact />
          {m.status === 'completed' ? null : (
            <button
              type="button"
              className="tf-btn tf-btn-quiet tf-btn-sm !h-9 !px-2"
              onClick={() => setEditing(m)}
              aria-label={`Edit kick-off of ${codeTitle(m.code) ?? `match ${m.match_number}`}`}
              title="Edit kick-off and pitch"
              data-testid="edit-kickoff"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
          </div>
        )}
        empty={
          format.type === 'league' ? (
            'No fixtures yet. Generate the league fixtures above.'
          ) : (
            <>
              No fixtures yet. They are generated when you finish the {format.type === 'knockout' ? 'knockout' : 'group'} draw in the{' '}
              <Link to={path('/admin/auction')} className="text-ink underline underline-offset-4">
                console’s Tournament panel
              </Link>
              .
            </>
          )
        }
      />

      <EditKickoffDialog match={editing} pitches={pitches} onClose={() => setEditing(null)} onSaved={() => void loadData()} />

      {/* MANUAL FIXTURE MODAL */}
      <Modal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} title="Create Match Fixture">
        <form onSubmit={handleCreateManualFixture} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                Home Team
              </label>
              <select
                required
                value={homeTeamId}
                onChange={(e) => setHomeTeamId(e.target.value)}
                className="tf-input w-full"
              >
                <option value="">Select Home Team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                Away Team
              </label>
              <select
                required
                value={awayTeamId}
                onChange={(e) => setAwayTeamId(e.target.value)}
                className="tf-input w-full"
              >
                <option value="">Select Away Team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                Tournament Stage
              </label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as any)}
                className="tf-input w-full"
              >
                <option value="group">Group stage</option>
                <option value="quarter_final">Quarter-final</option>
                <option value="semi_final">Semi-final</option>
                <option value="third_place">Losers’ final</option>
                <option value="final">Final</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-1">
                Venue
              </label>
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                className="tf-input w-full"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <input
              type="checkbox"
              id="isKnockout"
              checked={isKnockout}
              onChange={(e) => setIsKnockout(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <label htmlFor="isKnockout" className="text-xs text-ink font-semibold cursor-pointer">
              Is Knockout Match (Winner advances automatically)
            </label>
          </div>

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsAddModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Schedule Match
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/** Sport switch (src/lib/sport): badminton tournaments get their own page. */
export const AdminFixturesPage: React.FC = () => {
  const { tournament } = useTournament();
  return featuresOf(tournament).categories ? <BadmintonAdminFixturesPage /> : <FootballAdminFixturesPage />;
};
