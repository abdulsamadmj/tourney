import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Match, Team, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Scoreboard } from '@/components/ui/Scoreboard';
import { Plus, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTournamentPath } from '@/features/tournament/TournamentContext';

export const AdminFixturesPage: React.FC = () => {
  const path = useTournamentPath();
  const { success, error } = useToast();
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);

  // Manual fixture modal
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [homeTeamId, setHomeTeamId] = useState('');
  const [awayTeamId, setAwayTeamId] = useState('');
  const [stage, setStage] = useState<'group' | 'semi_final' | 'final'>('group');
  const [scheduledAt, setScheduledAt] = useState('');
  const [venue, setVenue] = useState('Turf 1');
  const [isKnockout, setIsKnockout] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      const { tournament, settings: s } = await dataService.getTournament();
      setSettings(s);
      const [matchesData, teamsData] = await Promise.all([
        dataService.getMatches(tournament.id),
        dataService.getTeams(tournament.id),
      ]);
      setMatches(matchesData);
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
      const todayStr = new Date().toISOString().split('T')[0];
      const startDateTime = `${todayStr}T10:00:00`;

      await dataService.generateSequentialFixtures(
        settings.tournament_id,
        settings.format,
        startDateTime,
        settings.match_duration_minutes,
        settings.break_duration_minutes + settings.default_time_between_matches_minutes,
        'Turf 1'
      );

      success('Fixtures Generated', 'Sequential single-turf schedule created successfully.');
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
        is_knockout: isKnockout,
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
      {/* Header row: title and the one primary action */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tf-page-title font-display text-ink text-2xl font-bold tracking-tight">
            Fixtures & Sequential Scheduler
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Single-turf sequential match ordering with automatic knockout slot progression.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={handleGenerateFixtures}
            isLoading={isGenerating}
            className="text-xs font-display"
          >
            <Wand2 className="w-4 h-4" />
            Auto-Generate Sequential Schedule
          </Button>

          <Button variant="primary" onClick={() => setIsAddModalOpen(true)} className="text-xs font-display">
            <Plus className="w-4 h-4" />
            Add Match
          </Button>
        </div>
      </div>

      {/* Scheduler settings strip */}
      <div className="tf-panel grid grid-cols-2 sm:grid-cols-4 divide-x divide-line">
        <div className="tf-stat px-5 py-3">
          <div className="font-display text-2xl font-bold text-ink tabular-nums leading-none">
            {settings?.match_duration_minutes || 20}
            <span className="text-xs font-mono text-muted ml-1">min</span>
          </div>
          <div className="mt-1.5 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
            Match Duration
          </div>
        </div>
        <div className="tf-stat px-5 py-3">
          <div className="font-display text-2xl font-bold text-ink tabular-nums leading-none">
            {settings?.default_time_between_matches_minutes || 10}
            <span className="text-xs font-mono text-muted ml-1">min</span>
          </div>
          <div className="mt-1.5 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
            Interval Gap
          </div>
        </div>
        <div className="tf-stat px-5 py-3">
          <div className="font-display text-2xl font-bold text-ink uppercase leading-none">
            {settings?.format.replace('_', ' ')}
          </div>
          <div className="mt-1.5 text-[11px] font-display font-bold uppercase tracking-wider text-muted">
            Format
          </div>
        </div>
        <div className="px-5 py-3 flex items-center">
          <Link to={path('/admin/matches')} className="text-ink font-bold text-xs flex items-center gap-1 underline decoration-accent decoration-2 underline-offset-4">
            Open Live Match Scorer Console →
          </Link>
        </div>
      </div>

      {/* Fixtures List */}
      <div className="space-y-3">
        {matches.map((match) => (
          <div key={match.id} className="relative group">
            <Scoreboard match={match} />
          </div>
        ))}

        {matches.length === 0 && (
          <div className="tf-panel py-16 text-center text-muted text-sm">
            No fixtures scheduled yet. Click "Auto-Generate Sequential Schedule" above to generate matches!
          </div>
        )}
      </div>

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
                <option value="group">Group Stage</option>
                <option value="semi_final">Semi-Final</option>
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
